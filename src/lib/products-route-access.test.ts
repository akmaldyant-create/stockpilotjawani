import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET } from "../app/api/products/route";
import { prisma } from "./prisma";

function reportingRequest(
  token?: string,
  view = "ads-reporting-costs",
  asOfValues: string[] = [],
) {
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  const url = new URL("https://stockpilot.test/api/products");
  url.searchParams.set("view", view);
  for (const asOf of asOfValues) url.searchParams.append("asOf", asOf);
  return new NextRequest(url, {
    method: "GET",
    headers,
  });
}

test("endpoint reporting menolak request tanpa bearer token", async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  try {
    const response = await GET(reportingRequest());
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
  } finally {
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});

test("bearer token read-only menolak asOf invalid atau ganda sebelum query database", async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  try {
    for (const values of [[""], ["2026-02-30"], ["2026-08-10T00:00:00Z"], ["2026-08-10", "2026-08-10"]]) {
      const response = await GET(reportingRequest("readonly-test", "ads-reporting-costs", values));
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), {
        error: "Parameter asOf harus berupa satu tanggal valid dengan format YYYY-MM-DD",
      });
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    }
  } finally {
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});

test("jalur historical reporting hanya memuat operasi baca", () => {
  const source = readFileSync(new URL("../domains/products/ads-reporting.ts", import.meta.url), "utf8");
  const start = source.indexOf("async function getHistoricalAdsReportingCosts");
  const end = source.indexOf("export async function getAdsReportingCosts", start);
  assert.ok(start >= 0 && end > start);
  const historicalRoute = source.slice(start, end);
  assert.doesNotMatch(historicalRoute, /\b(?:INSERT|UPDATE|DELETE|UPSERT|MERGE|CALL)\b/i);
  assert.doesNotMatch(
    historicalRoute,
    /\.\$?(?:create|createMany|update|updateMany|upsert|delete|deleteMany|executeRaw|executeRawUnsafe)\s*\(/,
  );
});

test("caller legacy tanpa asOf tetap menerima shape lama persis", { concurrency: false }, async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  const mutablePrisma = prisma as unknown as { $transaction: typeof prisma.$transaction };
  const originalTransaction = mutablePrisma.$transaction;
  const sqlQueries: string[] = [];
  let transactionOptions: unknown;

  const fakeTx = {
    product: { count: async () => 1 },
    scalevMapping: { findMany: async () => [] },
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      sqlQueries.push(sql);
      if (sql.includes('SELECT p.sku, p.name, p."parentSku"')) {
        return [{
          sku: "KCM-BXO-CM-3040",
          parentSku: "KCM-BXO",
          name: "Bexo",
          hpp: 123,
        }];
      }
      if (sql.includes('AS "catalogVersion"')) return [{ catalogVersion: "legacy-version" }];
      throw new Error(`Query test tidak dikenali: ${sql.slice(0, 80)}`);
    },
  };

  mutablePrisma.$transaction = (async (callback: (tx: typeof fakeTx) => Promise<unknown>, options: unknown) => {
    transactionOptions = options;
    return callback(fakeTx);
  }) as unknown as typeof prisma.$transaction;

  try {
    const response = await GET(reportingRequest("readonly-test"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), {
      products: [{
        sku: "KCM-BXO-CM-3040",
        parentSku: "KCM-BXO",
        name: "Bexo",
        hpp: 123,
      }],
      mappings: [],
      catalogVersion: "legacy-version",
      total: 1,
      page: 1,
      totalPages: 1,
    });
    assert.deepEqual(transactionOptions, { isolationLevel: "RepeatableRead" });
    const versionSql = sqlQueries.find((sql) => sql.includes('AS "catalogVersion"'));
    assert.ok(versionSql);
    assert.doesNotMatch(versionSql, /string_agg|ads-reporting-costs-as-of-v1/i);
  } finally {
    mutablePrisma.$transaction = originalTransaction;
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});

test("endpoint historical membentuk snapshot received as-of dalam transaksi read-only", { concurrency: false }, async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  const mutablePrisma = prisma as unknown as { $transaction: typeof prisma.$transaction };
  const originalTransaction = mutablePrisma.$transaction;
  const sqlQueries: string[] = [];
  let transactionOptions: unknown;

  const fakeTx = {
    product: { count: async () => 1 },
    scalevMapping: { findMany: async () => [] },
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      sqlQueries.push(sql);
      if (sql.includes('SELECT p.id, p.sku, p.name, p."parentSku"')) {
        return [{
          id: "product-1",
          sku: "KCM-BXO-CM-3040",
          name: "Bexo",
          parentSku: "KCM-BXO",
          manualHpp: 999,
          initialHpp: 50,
        }];
      }
      if (sql.includes('po.status = \'RECEIVED\'') && sql.includes('AS "purchaseOrderId"')) {
        return [{
          productId: "product-1",
          purchaseOrderId: "po-1",
          purchaseOrderItemId: "item-1",
          status: "RECEIVED",
          effectiveAt: new Date("2026-08-10T10:00:00.000Z"),
          price: 100,
          qty: 2,
        }];
      }
      if (sql.includes('AS "purchaseOrderId"')) return [];
      if (sql.includes('AS "catalogVersion"')) return [{ catalogVersion: "historical-version" }];
      throw new Error(`Query test tidak dikenali: ${sql.slice(0, 80)}`);
    },
  };

  mutablePrisma.$transaction = (async (callback: (tx: typeof fakeTx) => Promise<unknown>, options: unknown) => {
    transactionOptions = options;
    return callback(fakeTx);
  }) as unknown as typeof prisma.$transaction;

  try {
    const response = await GET(reportingRequest(
      "readonly-test",
      "ads-reporting-costs",
      ["2026-08-10"],
    ));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = await response.json();
    assert.equal(body.catalogVersion, "historical-version");
    assert.deepEqual(body.products, [{
      sku: "KCM-BXO-CM-3040",
      parentSku: "KCM-BXO",
      name: "Bexo",
      hpp: 100,
      cost: {
        value: 100,
        asOf: "2026-08-10",
        source: "received",
        quality: "reconstructed",
        sourceRef: body.products[0].cost.sourceRef,
      },
    }]);
    assert.match(body.products[0].cost.sourceRef, /^stockpilot-cost-v1:received:[a-f0-9]{64}$/);
    assert.deepEqual(transactionOptions, { isolationLevel: "RepeatableRead" });
    assert.equal(sqlQueries.length, 4);
    const committedSql = sqlQueries.find((sql) => sql.includes("po.status IN ('APPROVED', 'ORDERED', 'PAID')"));
    assert.ok(committedSql);
    assert.match(committedSql, /COALESCE\(poi\."approvedQty", poi\.quantity\)::float AS qty/);
    assert.match(committedSql, /po\."receivedDate" IS NULL/);
    const versionSql = sqlQueries.find((sql) => sql.includes('AS "catalogVersion"'));
    assert.ok(versionSql);
    assert.match(versionSql, /string_agg\(\s*md5\(jsonb_build_array/i);
    assert.match(versionSql, /\?::text/);
    for (const sql of sqlQueries) {
      assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|UPSERT|MERGE|CALL)\b/i);
    }
  } finally {
    mutablePrisma.$transaction = originalTransaction;
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});

test("katalog reporting mengirim applyToHistory dan applyFrom ke jdm-ads", { concurrency: false }, async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  const mutablePrisma = prisma as unknown as { $transaction: typeof prisma.$transaction };
  const originalTransaction = mutablePrisma.$transaction;

  const fakeTx = {
    product: { count: async () => 1 },
    scalevMapping: {
      findMany: async () => [{
        itemName: "Bexo Lens",
        qtyPerOrder: 1,
        offerSku: null,
        reportingParentSku: null,
        isPrimary: false,
        applyToHistory: true,
        applyFrom: new Date("2026-04-02T00:00:00.000Z"),
        product: { sku: "KCM-BXO-CM-3040" },
      }],
    },
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes('SELECT p.sku, p.name, p."parentSku"')) {
        return [{
          sku: "KCM-BXO-CM-3040",
          parentSku: "KCM-BXO",
          name: "Bexo",
          hpp: 123,
        }];
      }
      if (sql.includes('AS "catalogVersion"')) return [{ catalogVersion: "history-version" }];
      throw new Error(`Query test tidak dikenali: ${sql.slice(0, 80)}`);
    },
  };

  mutablePrisma.$transaction = (async (callback: (tx: typeof fakeTx) => Promise<unknown>) => {
    return callback(fakeTx);
  }) as unknown as typeof prisma.$transaction;

  try {
    const response = await GET(reportingRequest("readonly-test"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.mappings, [{
      itemName: "Bexo Lens",
      sku: "KCM-BXO-CM-3040",
      qtyPerOrder: 1,
      applyToHistory: true,
      applyFrom: "2026-04-02",
    }]);
  } finally {
    mutablePrisma.$transaction = originalTransaction;
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});

test("bearer token read-only tidak bisa membuka view produk biasa", async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  try {
    const response = await GET(reportingRequest("readonly-test", "regular-products"));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "Token read-only hanya dapat mengakses katalog SKU, pencarian produk, atau biaya reporting iklan",
    });
  } finally {
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});
