import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { GET } from "../app/api/products/route";
import { prisma } from "./prisma";
import {
  purchaseAvgHppSubquery,
  resolveSkuSearchHpp,
  skuSearchNeedle,
  toSkuSearchItem,
  type SkuSearchCostRow,
} from "./effective-hpp";

type SqlLike = { strings: readonly string[]; values: readonly unknown[] };

function isSql(value: unknown): value is SqlLike {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { strings?: unknown; values?: unknown };
  return Array.isArray(candidate.strings) && Array.isArray(candidate.values);
}

function flattenSql(strings: readonly string[], values: readonly unknown[]): string {
  let sql = "";
  for (let i = 0; i < strings.length; i += 1) {
    sql += strings[i] ?? "";
    if (i >= values.length) continue;
    const value = values[i];
    sql += isSql(value) ? flattenSql(value.strings, value.values) : "?";
  }
  return sql;
}

type StoredProduct = SkuSearchCostRow & { id: string };

function searchRank(product: StoredProduct, needle: string): number | null {
  const q = needle.toUpperCase();
  const sku = product.sku.trim().toUpperCase();
  const name = product.name.toUpperCase();
  if (!sku.includes(q) && !name.includes(q)) return null;
  return sku.startsWith(q) ? 0 : 1;
}

function searchProducts(products: StoredProduct[], needle: string, limit: number): SkuSearchCostRow[] {
  return products
    .flatMap((product) => {
      const rank = searchRank(product, needle);
      return rank == null ? [] : [{ product, rank }];
    })
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      const aSku = a.product.sku.trim().toUpperCase();
      const bSku = b.product.sku.trim().toUpperCase();
      if (aSku !== bSku) return aSku < bSku ? -1 : 1;
      if (a.product.id === b.product.id) return 0;
      return a.product.id < b.product.id ? -1 : 1;
    })
    .slice(0, limit)
    .map(({ product }) => ({
      sku: product.sku,
      name: product.name,
      parentSku: product.parentSku,
      isActive: product.isActive,
      manualHpp: product.manualHpp,
      purchaseAvg: product.purchaseAvg,
      initialHpp: product.initialHpp,
    }));
}

const FIXTURE: StoredProduct[] = [
  {
    id: "p-prefix",
    sku: "KCM-BXO-30",
    name: "Bexo cokelat",
    parentSku: "KCM-BXO",
    isActive: true,
    manualHpp: 15_000,
    purchaseAvg: 9_000,
    initialHpp: 1_000,
  },
  {
    id: "p-sku-mid",
    sku: "AKH-KCM-1",
    name: "Dus polos",
    parentSku: null,
    isActive: false,
    manualHpp: null,
    purchaseAvg: 8_000,
    initialHpp: 500,
  },
  {
    id: "p-name",
    sku: "ZZ-1",
    name: "Paket kcm mini",
    parentSku: null,
    isActive: true,
    manualHpp: null,
    purchaseAvg: 0,
    initialHpp: 4_000,
  },
  {
    id: "p-zero",
    sku: "WW-KCM",
    name: "Tanpa biaya",
    parentSku: "   ",
    isActive: true,
    manualHpp: 0,
    purchaseAvg: 0,
    initialHpp: 0,
  },
  {
    id: "p-empty",
    sku: "VV-KCM",
    name: "Kosong biaya",
    parentSku: null,
    isActive: true,
    manualHpp: null,
    purchaseAvg: null,
    initialHpp: null,
  },
  {
    id: "p-manual-zero",
    sku: "UU-KCM",
    name: "Manual nol",
    parentSku: "UU",
    isActive: true,
    manualHpp: 0,
    purchaseAvg: 7_500,
    initialHpp: 50,
  },
  {
    id: "p-literal",
    sku: "100%OFF",
    name: "Diskon",
    parentSku: null,
    isActive: true,
    manualHpp: 2_000,
    purchaseAvg: null,
    initialHpp: null,
  },
  {
    id: "p-not-literal",
    sku: "100XOFF",
    name: "Bukan wildcard",
    parentSku: null,
    isActive: true,
    manualHpp: 2_000,
    purchaseAvg: null,
    initialHpp: null,
  },
  {
    id: "p-other",
    sku: "OTHER-1",
    name: "Bukan hasil",
    parentSku: "OTHER",
    isActive: true,
    manualHpp: 99,
    purchaseAvg: null,
    initialHpp: null,
  },
];

function skuSearchRequest(params: Record<string, string | undefined>, token?: string) {
  const url = new URL("https://stockpilot.test/api/products");
  url.searchParams.set("view", "sku-search");
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return new NextRequest(url, {
    method: "GET",
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  });
}

function installSearchDb(products: StoredProduct[]) {
  const mutable = prisma as unknown as {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  };
  const original = mutable.$queryRaw;
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  mutable.$queryRaw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = flattenSql(strings, values);
    calls.push({ sql, values });
    const needle = String(values[0]);
    const limit = Number(values[3]);
    return searchProducts(products, needle, limit);
  };
  return {
    calls,
    restore() {
      mutable.$queryRaw = original;
    },
  };
}

async function withReadonlyToken<T>(run: () => Promise<T>) {
  const previous = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previous;
  }
}

function assertSearchSql(sql: string) {
  assert.match(sql, /strpos\(upper\(btrim\(p\.sku\)\), upper\(\?\)\) = 1/);
  assert.match(sql, /strpos\(upper\(btrim\(p\.sku\)\), upper\(\?\)\) > 0/);
  assert.match(sql, /strpos\(upper\(p\.name\), upper\(\?\)\) > 0/);
  assert.match(sql, /ORDER BY m\.match_rank ASC, upper\(btrim\(m\.sku\)\) ASC, m\.id ASC/);
  assert.match(sql, /po\.status != 'CANCELLED'/);
  assert.match(sql, /po\.status = 'RECEIVED'/);
  assert.match(sql, /AS avg_hpp/);
  assert.match(sql, /AND poi\."productId" IN \(SELECT id FROM matched\)/);
  assert.match(sql, /LIMIT \?/);
  assert.doesNotMatch(sql, /"isActive"\s*=/);
  assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|UPSERT|MERGE|CALL)\b/i);
  assert.doesNotMatch(sql, /\bLIKE\b|\bILIKE\b/i);
}

test("needle pencarian menolak q pendek dan memotong teks panjang", () => {
  assert.equal(skuSearchNeedle(null), null);
  assert.equal(skuSearchNeedle(""), null);
  assert.equal(skuSearchNeedle("  a  "), null);
  assert.equal(skuSearchNeedle("  "), null);
  assert.equal(skuSearchNeedle("ab"), "ab");
  assert.equal(skuSearchNeedle("  kcm  "), "kcm");
  assert.equal(skuSearchNeedle("x".repeat(140))?.length, 100);
});

test("HPP pencarian mengikuti prioritas manual, pembelian, initial dan mengosongkan nol", () => {
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: 15_000, purchaseAvg: 9_000, initialHpp: 1_000 }),
    { hpp: 15_000, hppSource: "manual" },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: null, purchaseAvg: 8_000, initialHpp: 500 }),
    { hpp: 8_000, hppSource: "purchase_avg" },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: null, purchaseAvg: null, initialHpp: 4_000 }),
    { hpp: 4_000, hppSource: "initial" },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: null, purchaseAvg: 0, initialHpp: 4_000 }),
    { hpp: 4_000, hppSource: "initial" },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: 0, purchaseAvg: 7_500, initialHpp: 50 }),
    { hpp: 7_500, hppSource: "purchase_avg" },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: -1, purchaseAvg: 7_500, initialHpp: 50 }),
    { hpp: 7_500, hppSource: "purchase_avg" },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: "15000", purchaseAvg: null, initialHpp: null }),
    { hpp: 15_000, hppSource: "manual" },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: null, purchaseAvg: null, initialHpp: null }),
    { hpp: null, hppSource: null },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: 0, purchaseAvg: 0, initialHpp: 0 }),
    { hpp: null, hppSource: null },
  );
  assert.deepEqual(
    resolveSkuSearchHpp({ manualHpp: Number.NaN, purchaseAvg: null, initialHpp: "" }),
    { hpp: null, hppSource: null },
  );
});

test("item pencarian hanya berisi kontrak dan parentSku kosong menjadi null", () => {
  assert.deepEqual(toSkuSearchItem({
    sku: "KCM-BXO-30",
    name: "Bexo cokelat",
    parentSku: "  ",
    isActive: false,
    manualHpp: 0,
    purchaseAvg: null,
    initialHpp: null,
  }), {
    sku: "KCM-BXO-30",
    name: "Bexo cokelat",
    parentSku: null,
    hpp: null,
    hppSource: null,
    isActive: false,
  });
});

test("subquery rata-rata pembelian dipakai bersama dan tidak disalin ulang", () => {
  const plain = purchaseAvgHppSubquery();
  assert.ok(isSql(plain));
  const sql = flattenSql(plain.strings, plain.values);
  assert.match(sql, /SUM\(CASE WHEN po\.status = 'RECEIVED'/);
  assert.match(sql, /COALESCE\(poi\."adjustedPrice", poi\."buyPrice"\)/);
  assert.match(sql, /COALESCE\(poi\."receivedQty", poi\.quantity\)/);
  assert.match(sql, /WHERE po\.status != 'CANCELLED'/);
  assert.match(sql, /AS avg_hpp/);
  assert.doesNotMatch(sql, /productId" IN/);

  const filteredQuery = purchaseAvgHppSubquery(
    Prisma.sql`AND poi."productId" IN (SELECT id FROM matched)`,
  );
  assert.ok(isSql(filteredQuery));
  const filtered = flattenSql(filteredQuery.strings, filteredQuery.values);
  assert.match(filtered, /AND poi\."productId" IN \(SELECT id FROM matched\)/);

  const productSources = [
    readFileSync(new URL("../app/api/products/route.ts", import.meta.url), "utf8"),
    readFileSync(new URL("../domains/products/catalog.ts", import.meta.url), "utf8"),
    readFileSync(new URL("../domains/products/ads-reporting.ts", import.meta.url), "utf8"),
  ].join("\n");
  const hpp = readFileSync(new URL("./hpp.ts", import.meta.url), "utf8");
  assert.equal(productSources.match(/purchaseAvgHppSubquery\(/g)?.length, 3);
  assert.equal(hpp.match(/purchaseAvgHppSubquery\(/g)?.length, 1);
  assert.doesNotMatch(productSources, /AS avg_hpp/);
  assert.doesNotMatch(hpp, /AS avg_hpp/);
});

test("sku-search menolak request tanpa bearer token yang sama dengan katalog", async () => {
  const previous = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  const db = installSearchDb(FIXTURE);
  try {
    const response = await GET(skuSearchRequest({ q: "kcm" }));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
    assert.equal(db.calls.length, 0);
  } finally {
    db.restore();
    if (previous === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previous;
  }
});

test("q pendek tidak membuka query dan mengembalikan items kosong", { concurrency: false }, async () => {
  const db = installSearchDb(FIXTURE);
  try {
    await withReadonlyToken(async () => {
      for (const q of [undefined, "", " ", "k", "  x "]) {
        const response = await GET(skuSearchRequest({ q }, "readonly-test"));
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        assert.deepEqual(await response.json(), { items: [] });
      }
    });
    assert.equal(db.calls.length, 0);
  } finally {
    db.restore();
  }
});

test("pencarian mengurutkan awalan SKU, lalu nama atau SKU yang mengandung q", { concurrency: false }, async () => {
  const db = installSearchDb(FIXTURE);
  try {
    await withReadonlyToken(async () => {
      const lower = await GET(skuSearchRequest({ q: "kcm", limit: "20" }, "readonly-test"));
      const mixed = await GET(skuSearchRequest({ q: "KcM" }, "readonly-test"));
      assert.equal(lower.status, 200);
      const lowerBody = await lower.json();
      const mixedBody = await mixed.json();
      const expected = [
        {
          sku: "KCM-BXO-30",
          name: "Bexo cokelat",
          parentSku: "KCM-BXO",
          hpp: 15_000,
          hppSource: "manual",
          isActive: true,
        },
        {
          sku: "AKH-KCM-1",
          name: "Dus polos",
          parentSku: null,
          hpp: 8_000,
          hppSource: "purchase_avg",
          isActive: false,
        },
        {
          sku: "UU-KCM",
          name: "Manual nol",
          parentSku: "UU",
          hpp: 7_500,
          hppSource: "purchase_avg",
          isActive: true,
        },
        {
          sku: "VV-KCM",
          name: "Kosong biaya",
          parentSku: null,
          hpp: null,
          hppSource: null,
          isActive: true,
        },
        {
          sku: "WW-KCM",
          name: "Tanpa biaya",
          parentSku: null,
          hpp: null,
          hppSource: null,
          isActive: true,
        },
        {
          sku: "ZZ-1",
          name: "Paket kcm mini",
          parentSku: null,
          hpp: 4_000,
          hppSource: "initial",
          isActive: true,
        },
      ];
      assert.deepEqual(lowerBody, { items: expected });
      assert.deepEqual(mixedBody, { items: expected });
      assert.deepEqual(Object.keys(lowerBody), ["items"]);
      assert.deepEqual(
        Object.keys(lowerBody.items[0]),
        ["sku", "name", "parentSku", "hpp", "hppSource", "isActive"],
      );

      const byName = await GET(skuSearchRequest({ q: "paket" }, "readonly-test"));
      assert.deepEqual(await byName.json(), {
        items: [{
          sku: "ZZ-1",
          name: "Paket kcm mini",
          parentSku: null,
          hpp: 4_000,
          hppSource: "initial",
          isActive: true,
        }],
      });

      const literal = await GET(skuSearchRequest({ q: "100%" }, "readonly-test"));
      const literalBody = await literal.json();
      assert.deepEqual(literalBody.items.map((item: { sku: string }) => item.sku), ["100%OFF"]);
    });

    assert.equal(db.calls.length, 4);
    for (const call of db.calls) assertSearchSql(call.sql);
    assert.deepEqual(
      db.calls[0].values.filter((value) => !isSql(value)),
      ["kcm", "kcm", "kcm", 20],
    );
    assert.deepEqual(
      db.calls[1].values.filter((value) => !isSql(value)),
      ["KcM", "KcM", "KcM", 20],
    );
  } finally {
    db.restore();
  }
});

test("limit bawaan 20, maksimum 50, dan limit eksplisit dipotong di SQL", { concurrency: false }, async () => {
  const products: StoredProduct[] = Array.from({ length: 60 }, (_, index) => ({
    id: `id-${String(index).padStart(3, "0")}`,
    sku: `SKU-${String(index).padStart(3, "0")}`,
    name: `Nama ${index}`,
    parentSku: null,
    isActive: true,
    manualHpp: 100,
    purchaseAvg: null,
    initialHpp: null,
  }));
  const db = installSearchDb(products);
  try {
    await withReadonlyToken(async () => {
      const defaults = await GET(skuSearchRequest({ q: "sku" }, "readonly-test"));
      const capped = await GET(skuSearchRequest({ q: "sku", limit: "500" }, "readonly-test"));
      const exact = await GET(skuSearchRequest({ q: "sku", limit: "7" }, "readonly-test"));
      assert.equal((await defaults.json()).items.length, 20);
      assert.equal((await capped.json()).items.length, 50);
      const exactBody = await exact.json();
      assert.equal(exactBody.items.length, 7);
      assert.equal(exactBody.items[0].sku, "SKU-000");
      assert.equal(exactBody.items[6].sku, "SKU-006");
      assert.equal(exactBody.items[0].hpp, 100);
      assert.equal(exactBody.items[0].hppSource, "manual");
    });
    assert.deepEqual(db.calls.map((call) => call.values[3]), [20, 50, 7]);
  } finally {
    db.restore();
  }
});

test("kegagalan database sku-search mengembalikan items kosong", { concurrency: false }, async () => {
  const mutable = prisma as unknown as {
    $queryRaw: () => Promise<unknown>;
  };
  const original = mutable.$queryRaw;
  mutable.$queryRaw = async () => {
    throw new Error("db down");
  };
  const originalError = console.error;
  console.error = () => {};
  try {
    await withReadonlyToken(async () => {
      const response = await GET(skuSearchRequest({ q: "kcm" }, "readonly-test"));
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        error: "Database connection failed",
        items: [],
      });
    });
  } finally {
    console.error = originalError;
    mutable.$queryRaw = original;
  }
});
