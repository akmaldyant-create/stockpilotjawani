import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  getCachedSidebarAlerts,
  getCachedUnmappedCount,
  invalidateSidebarAlertsCache,
  loadSidebarAlertCounts,
  summarizeSidebarAlerts,
  type SidebarAlertRows,
} from "./sidebar-alerts";

const fixture: SidebarAlertRows = {
  negativeProducts: [{ productId: "p1" }, { productId: "p2" }],
  unmappedScalev: [
    { itemName: "Sabun" },
    { itemName: " sabun " },
    { itemName: "Item Renamed", scalevVariantUniqueId: "var_1" },
    { itemName: "Botol" },
  ],
  unmappedGudang: [{ itemName: "SKU-1" }, { itemName: "SKU-2" }],
  unmappedShopee: [
    { skuInduk: "IND", namaVariasi: "Merah" },
    { skuInduk: " IND ", namaVariasi: " putih " },
    { skuInduk: "IND", namaVariasi: "Biru" },
  ],
  scalevMappings: [{ itemName: "sabun" }, { itemName: "Item Lama", scalevVariantUniqueId: "var_1" }],
  gudangMappings: [{ gudangSku: "sku-1" }],
  shopeeMappings: [
    { skuInduk: "ind", namaVariasi: "merah" },
    { skuInduk: "ind", namaVariasi: "putih" },
  ],
  pendingApprovals: 4,
  siapDiorder: 7,
};

test("badge sidebar pada fixture sama dengan agregasi lama", () => {
  // Sabun dan " sabun " sudah termap; Botol belum.
  // SKU-1 termap; SKU-2 belum. Variasi Merah termap; Biru belum. 1 + 1 + 1 = 3.
  // Badge Pembelian yang tampil adalah siapDiorder, bukan hitungan ROP.
  assert.deepEqual(summarizeSidebarAlerts(fixture), {
    pembelian: 0,
    stokMinus: 2,
    mapping: 3,
    pendingApprovals: 4,
    siapDiorder: 7,
  });
});

test("loader alert sidebar tidak menjalankan calculateRop dan mengembalikan angka fixture", async () => {
  const calls: { model: string; args: unknown }[] = [];
  const find = (model: string, rows: unknown) => ({
    findMany(args: object) {
      calls.push({ model, args });
      return Promise.resolve(rows);
    },
  });

  const db = {
    inventory: find("inventory", fixture.negativeProducts),
    unmappedItem: {
      findMany(args: object) {
        calls.push({ model: "unmappedItem", args });
        const where = (args as { where?: { source?: string; ignoredAt?: unknown; OR?: unknown[] } }).where;
        if (where?.source === "gudang") {
          assert.equal(where.ignoredAt, null);
          return Promise.resolve(fixture.unmappedGudang);
        }
        assert.equal(where?.ignoredAt, null);
        assert.deepEqual(where?.OR, [
          { source: "mengantar" },
          { source: "scalev", store: { requireMapping: true } },
        ]);
        return Promise.resolve(fixture.unmappedScalev);
      },
    },
    unmappedShopeeItem: find("unmappedShopeeItem", fixture.unmappedShopee),
    scalevMapping: find("scalevMapping", fixture.scalevMappings),
    gudangMapping: find("gudangMapping", fixture.gudangMappings),
    shopeeMapping: find("shopeeMapping", fixture.shopeeMappings),
    purchaseOrder: {
      count(args: object) {
        calls.push({ model: "purchaseOrder", args });
        const status = (args as { where?: { status?: string } }).where?.status;
        if (status === "PENDING_APPROVAL") return Promise.resolve(fixture.pendingApprovals);
        if (status === "APPROVED") return Promise.resolve(fixture.siapDiorder);
        throw new Error(`status PO tidak dikenal: ${status}`);
      },
    },
    product: {
      findMany() {
        throw new Error("calculateRop tidak boleh memuat katalog");
      },
    },
    purchaseOrderItem: {
      groupBy() {
        throw new Error("groupBy ROP tidak boleh dijalankan");
      },
    },
  };

  const first = await loadSidebarAlertCounts(db);
  const second = await loadSidebarAlertCounts(db);

  assert.deepEqual(first, {
    pembelian: 0,
    stokMinus: 2,
    mapping: 3,
    pendingApprovals: 4,
    siapDiorder: 7,
  });
  assert.deepEqual(second, first);
  assert.equal(calls.length, 18);
  assert.deepEqual(
    calls.map((call) => call.model),
    [
      "inventory",
      "unmappedItem",
      "unmappedItem",
      "unmappedShopeeItem",
      "scalevMapping",
      "gudangMapping",
      "shopeeMapping",
      "purchaseOrder",
      "purchaseOrder",
      "inventory",
      "unmappedItem",
      "unmappedItem",
      "unmappedShopeeItem",
      "scalevMapping",
      "gudangMapping",
      "shopeeMapping",
      "purchaseOrder",
      "purchaseOrder",
    ],
  );
  assert.deepEqual(calls[0]?.args, {
    where: { quantity: { lt: 0 }, product: { isActive: true } },
    select: { productId: true },
    distinct: ["productId"],
  });
});

test("route sidebar memakai getCachedSidebarAlerts dan tidak memanggil calculateRop", () => {
  const route = readFileSync(new URL("../app/api/sidebar-alerts/route.ts", import.meta.url), "utf8");
  const loader = readFileSync(new URL("./sidebar-alerts.ts", import.meta.url), "utf8");
  assert.match(route, /getCachedSidebarAlerts/);
  assert.doesNotMatch(route, /calculateRop\s*\(/);
  assert.doesNotMatch(loader, /calculateRop\s*\(/);
  assert.doesNotMatch(loader, /dailySales/);
});

test("loadSidebarAlertCounts memakai 1 query SQL saat $queryRaw tersedia", async () => {
  let sqlCalls = 0;
  const unexpected = () => {
    throw new Error("findMany/count tidak boleh dipanggil saat $queryRaw tersedia");
  };
  const db = {
    inventory: { findMany: unexpected },
    unmappedItem: { findMany: unexpected },
    unmappedShopeeItem: { findMany: unexpected },
    scalevMapping: { findMany: unexpected },
    gudangMapping: { findMany: unexpected },
    shopeeMapping: { findMany: unexpected },
    purchaseOrder: { count: unexpected },
    async $queryRaw() {
      sqlCalls += 1;
      return [{ stokMinus: 3, mapping: 5, pendingApprovals: 2, siapDiorder: 4 }] as never;
    },
  };

  const result = await loadSidebarAlertCounts(db);
  assert.equal(sqlCalls, 1);
  assert.deepEqual(result, {
    pembelian: 0,
    stokMinus: 3,
    mapping: 5,
    pendingApprovals: 2,
    siapDiorder: 4,
  });
});

test("getCachedSidebarAlerts menggunakan cache dan segar lagi setelah invalidateSidebarAlertsCache", async () => {
  invalidateSidebarAlertsCache();
  let sqlCalls = 0;
  const db = {
    inventory: { findMany: async () => [] },
    unmappedItem: { findMany: async () => [] },
    unmappedShopeeItem: { findMany: async () => [] },
    scalevMapping: { findMany: async () => [] },
    gudangMapping: { findMany: async () => [] },
    shopeeMapping: { findMany: async () => [] },
    purchaseOrder: { count: async () => 0 },
    async $queryRaw() {
      sqlCalls += 1;
      return [{ stokMinus: sqlCalls, mapping: 1, pendingApprovals: 2, siapDiorder: 3 }] as never;
    },
  };

  try {
    const first = await getCachedSidebarAlerts(db);
    const second = await getCachedSidebarAlerts(db);
    assert.equal(sqlCalls, 1);
    assert.deepEqual(second, first);

    invalidateSidebarAlertsCache();
    const third = await getCachedSidebarAlerts(db);
    assert.equal(sqlCalls, 2);
    assert.equal(third.stokMinus, 2);
  } finally {
    invalidateSidebarAlertsCache();
  }
});

test("SIDEBAR_ALERTS_SQL menghindari OR di dalam NOT EXISTS dan cache unmapped-count ter-invalidasi", async () => {
  const loader = readFileSync(new URL("./sidebar-alerts.ts", import.meta.url), "utf8");
  assert.doesNotMatch(loader, /NULLIF\(btrim\(COALESCE/);
  assert.match(loader, /WHERE "status" = 'APPROVED'/);

  invalidateSidebarAlertsCache();
  let loads = 0;
  try {
    const first = await getCachedUnmappedCount("scalev:1:0", async () => {
      loads += 1;
      return 12;
    });
    const second = await getCachedUnmappedCount("scalev:1:0", async () => {
      loads += 1;
      return 99;
    });
    assert.equal(first, 12);
    assert.equal(second, 12);
    assert.equal(loads, 1);

    invalidateSidebarAlertsCache();
    const third = await getCachedUnmappedCount("scalev:1:0", async () => {
      loads += 1;
      return 7;
    });
    assert.equal(third, 7);
    assert.equal(loads, 2);
  } finally {
    invalidateSidebarAlertsCache();
  }
});
