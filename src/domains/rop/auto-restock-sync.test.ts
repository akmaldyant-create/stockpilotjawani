import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { ColumnTypeEnum } from "@prisma/driver-adapter-utils";
import { dbContext } from "@/lib/prisma";
import {
  AUTO_RESTOCK_STATE_KEY,
  planAutoRestockUpdates,
  runAutoRestockSync,
  type AutoRestockProductRow,
} from "./auto-restock-sync";
import { clearGacorSignalsCache } from "./gacor-signals";
import type { GacorRopSignal, GacorSignalsResponse } from "./types";

function makeSignal(overrides: Partial<GacorRopSignal> & { parentSku: string }): GacorRopSignal {
  return {
    stage: "WINNING",
    settledAp7d: 100_000,
    settledIncomplete: false,
    settledSpend7d: 200_000,
    spendRecent3d: 50_000,
    spendToday: 0,
    adAgeDays: 15,
    firstSpendDate: "2026-11-10",
    ...overrides,
  };
}

function makeGacor(overrides: Partial<GacorSignalsResponse> = {}): GacorSignalsResponse {
  return {
    available: true,
    asOfDate: "2026-12-05",
    totalSpendToday: 250_000,
    adParentSkus: [],
    signals: {},
    ...overrides,
  };
}

test("planAutoRestockUpdates mematikan Meta-only jika spendToday = 0, menyalakan jika > 0, melindungi channel manual, dan tidak mengunci eks-ads historis / Non-Ads", () => {
  const products: AutoRestockProductRow[] = [
    // Iklan Meta mati hari ini (spendToday = 0), sebelumnya aktif -> harus distop
    { id: "p-off-1", sku: "KRS-A-M", parentSku: "KRS-A", reorderEnabled: true },
    // Iklan historis di adParentSkus tapi tidak ada di signals 30 hari -> eks-ads organik, TIDAK disentuh
    { id: "p-hist", sku: "HIST-1", parentSku: "HIST-SKU", reorderEnabled: true },
    // Channel manual (TikTok/Google/SV 7 hari terakhir) walau spendToday = 0 -> dilindungi, TIDAK dimatikan
    { id: "p-manual", sku: "TIK-M-1", parentSku: "TIK-M", reorderEnabled: true },
    // Channel manual yang sempat stop namun ada spendRecent3d > 0 dari upload CSV H-1 -> diaktifkan lagi
    { id: "p-manual-resume", sku: "TIK-R-1", parentSku: "TIK-R", reorderEnabled: false },
    // Iklan nyala hari ini (spendToday > 0), sebelumnya stop -> harus nyala lagi
    { id: "p-on-1", sku: "PKN-B-L", parentSku: "PKN-B", reorderEnabled: false },
    // Legacy tanpa parentSku, cocok prefix SKU -> spendToday > 0 -> tetap aktif (tidak masuk toEnableIds karena sudah true)
    { id: "p-legacy-on", sku: "PKN-B-XL", parentSku: null, reorderEnabled: true },
    // Legacy tanpa parentSku, cocok prefix KRS-A -> spendToday = 0 -> distop
    { id: "p-legacy-off", sku: "KRS-A-XL", parentSku: null, reorderEnabled: true },
    // Produk Non-Ads murni -> tidak boleh disentuh meski reorderEnabled true atau false
    { id: "p-nonads-1", sku: "ORG-X", parentSku: "ORG-X", reorderEnabled: true },
    { id: "p-nonads-2", sku: "ORG-Y", parentSku: null, reorderEnabled: false },
  ];

  const gacor = makeGacor({
    totalSpendToday: 120_000,
    adParentSkus: ["HIST-SKU", "KRS-A", "PKN-B", "TIK-M", "TIK-R"],
    signals: {
      "KRS-A": makeSignal({ parentSku: "KRS-A", stage: "IKLAN_MATI", spendToday: 0 }),
      "TIK-M": makeSignal({ parentSku: "TIK-M", stage: "WINNING", spendToday: 0, hasManualSpend7d: true }),
      "TIK-R": makeSignal({ parentSku: "TIK-R", stage: "WINNING", spendToday: 0, spendRecent3d: 90_000, hasManualSpend7d: true }),
      "PKN-B": makeSignal({ parentSku: "PKN-B", stage: "WINNING", spendToday: 120_000 }),
    },
  });

  const plan = planAutoRestockUpdates(products, gacor);
  assert.equal(plan.status, "SUCCEEDED");
  assert.equal(plan.reason, null);
  assert.equal(plan.checkedCount, 6);
  assert.equal(plan.totalActiveAdProducts, 4);
  assert.equal(plan.totalStoppedAdProducts, 2);
  assert.deepEqual(plan.toDisableIds.sort(), ["p-legacy-off", "p-off-1"]);
  assert.deepEqual(plan.toEnableIds.sort(), ["p-manual-resume", "p-on-1"]);
});

test("planAutoRestockUpdates menahan update saat Gacor unavailable atau totalSpendToday <= 0", () => {
  const products: AutoRestockProductRow[] = [
    { id: "p-1", sku: "KRS-A", parentSku: "KRS-A", reorderEnabled: true },
  ];

  const unavailable = planAutoRestockUpdates(
    products,
    makeGacor({ available: false, totalSpendToday: 0, adParentSkus: ["KRS-A"] }),
  );
  assert.equal(unavailable.status, "SKIPPED");
  assert.equal(unavailable.reason, "GACOR_UNAVAILABLE");
  assert.deepEqual(unavailable.toDisableIds, []);
  assert.deepEqual(unavailable.toEnableIds, []);

  const zeroTotalSpend = planAutoRestockUpdates(
    products,
    makeGacor({
      available: true,
      totalSpendToday: 0,
      adParentSkus: ["KRS-A"],
      signals: { "KRS-A": makeSignal({ parentSku: "KRS-A", spendToday: 0 }) },
    }),
  );
  assert.equal(zeroTotalSpend.status, "SKIPPED");
  assert.equal(zeroTotalSpend.reason, "NO_TODAY_SPEND_YET");
  assert.deepEqual(zeroTotalSpend.toDisableIds, []);
  assert.deepEqual(zeroTotalSpend.toEnableIds, []);
});

test("runAutoRestockSync memperbarui DB, menyimpan state, dan mengembalikan ringkasan", async () => {
  const executedSql: Array<{ sql: string; args: readonly unknown[] }> = [];
  const productRows: AutoRestockProductRow[] = [
    { id: "prod-stop", sku: "SKU-OFF", parentSku: "PAR-OFF", reorderEnabled: true },
    { id: "prod-resume", sku: "SKU-ON", parentSku: "PAR-ON", reorderEnabled: false },
    { id: "prod-nonads", sku: "NON-ADS", parentSku: "NON-ADS", reorderEnabled: true },
  ];

  const queryable = {
    provider: "postgres" as const,
    adapterName: "auto-restock-test",
    getConnectionInfo() {
      return { supportsRelationJoins: true };
    },
    async queryRaw(query: { sql: string; args: readonly unknown[] }) {
      executedSql.push(query);
      if (query.sql.includes('FROM "public"."Product"')) {
        return {
          columnNames: ["id", "sku", "parentSku", "reorderEnabled"],
          columnTypes: [
            ColumnTypeEnum.Text,
            ColumnTypeEnum.Text,
            ColumnTypeEnum.Text,
            ColumnTypeEnum.Boolean,
          ],
          rows: productRows.map((r) => [r.id, r.sku, r.parentSku, r.reorderEnabled]),
        };
      }
      if (query.sql.includes('"MengantarSyncState"') && /RETURNING/i.test(query.sql)) {
        return {
          columnNames: ["key", "value", "updatedAt"],
          columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.Text, ColumnTypeEnum.DateTime],
          rows: [[String(query.args[0] ?? AUTO_RESTOCK_STATE_KEY), String(query.args[1] ?? "{}"), new Date().toISOString()]],
        };
      }
      return { columnNames: [], columnTypes: [], rows: [] };
    },
    async executeRaw(query: { sql: string; args: readonly unknown[] }) {
      executedSql.push(query);
      return 1;
    },
    async executeScript() {
      return undefined;
    },
    async startTransaction() {
      return {
        ...queryable,
        options: { usePhantomQuery: false },
        async commit() { return undefined; },
        async rollback() { return undefined; },
      };
    },
    async dispose() {
      return undefined;
    },
  };

  const client = new PrismaClient({
    adapter: {
      provider: "postgres",
      adapterName: "auto-restock-test",
      connect: async () => queryable,
    },
  });

  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        asOfDate: "2026-12-05",
        totalSpendToday: 85_000,
        adParentSkus: ["PAR-OFF", "PAR-ON"],
        signals: {
          "PAR-OFF": makeSignal({ parentSku: "PAR-OFF", stage: "IKLAN_MATI", spendToday: 0 }),
          "PAR-ON": makeSignal({ parentSku: "PAR-ON", stage: "WINNING", spendToday: 85_000 }),
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as unknown as typeof fetch;

  try {
    const state = await dbContext.run(client, () =>
      runAutoRestockSync({
        trigger: "CRON",
        baseUrl: "https://gacor.test",
        token: "test-token",
        fetchImpl: mockFetch,
        now: new Date("2026-12-05T03:00:00.000Z"),
      }),
    );

    assert.equal(state.status, "SUCCEEDED");
    assert.equal(state.trigger, "CRON");
    assert.equal(state.asOfDate, "2026-12-05");
    assert.equal(state.checkedCount, 2);
    assert.equal(state.stoppedCount, 1);
    assert.equal(state.resumedCount, 1);
    assert.equal(state.totalStoppedAdProducts, 1);
    assert.equal(state.totalActiveAdProducts, 1);
    assert.equal(state.totalSpendToday, 85_000);

    const updateQueries = executedSql.filter((q) => q.sql.includes('UPDATE "public"."Product"'));
    assert.equal(updateQueries.length, 2);
    const stateSaved = executedSql.some((q) => q.args.includes(AUTO_RESTOCK_STATE_KEY));
    assert.equal(stateSaved, true);

    // Simulasi run kedua gagal HTTP 503: tidak boleh memakai cache Gacor sebelumnya (allowStaleFallback: false)
    executedSql.length = 0;
    const failedFetch = (async () => new Response("down", { status: 503 })) as unknown as typeof fetch;
    const skippedState = await dbContext.run(client, () =>
      runAutoRestockSync({
        trigger: "MANUAL",
        baseUrl: "https://gacor.test",
        token: "test-token",
        fetchImpl: failedFetch,
        now: new Date("2026-12-05T03:05:00.000Z"),
      }),
    );
    assert.equal(skippedState.status, "SKIPPED");
    assert.equal(skippedState.reason, "GACOR_UNAVAILABLE");
    assert.equal(executedSql.filter((q) => q.sql.includes('UPDATE "public"."Product"')).length, 0);
    assert.equal(executedSql.some((q) => q.args.includes(AUTO_RESTOCK_STATE_KEY)), true);
  } finally {
    clearGacorSignalsCache();
    await client.$disconnect();
  }
});

test("planAutoRestockUpdates mengabaikan SKU kemasan (isConsumable)", () => {
  const plan = planAutoRestockUpdates(
    [
      { id: "p-box", sku: "KDS-01", parentSku: "KDS", reorderEnabled: true, isConsumable: true },
    ],
    makeGacor({
      totalSpendToday: 50_000,
      signals: {
        KDS: makeSignal({ parentSku: "KDS", spendToday: 0 }),
      },
    }),
  );

  assert.equal(plan.status, "SUCCEEDED");
  assert.equal(plan.checkedCount, 0);
  assert.deepEqual(plan.toDisableIds, []);
  assert.deepEqual(plan.toEnableIds, []);
});
