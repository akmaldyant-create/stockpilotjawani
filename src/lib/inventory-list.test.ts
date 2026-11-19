import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { GET, inventoryResponse } from "../app/api/inventory/route";
import type { AccessSession } from "./access";
import {
  INVENTORY_MAX_PAGE_SIZE,
  inventoryOrderBy,
  inventoryWhere,
  loadInventoryList,
  type InventoryListDb,
} from "./inventory-list";
import {
  compareInventoryRows,
  inventoryStatusRank,
  type InventoryListRow,
  type InventorySortDir,
  type InventorySortKey,
} from "./inventory-sort";
import { DEFAULT_PAGE_SIZE } from "./pagination";

const owner: AccessSession = {
  userId: "owner",
  role: "OWNER",
  warehouseId: null,
  allowedFeatures: [],
  isActive: true,
};

type StoredRow = InventoryListRow & { active: boolean };

function row(input: {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  warehouseId: string;
  warehouseName: string;
  quantity: number;
  active?: boolean;
}): StoredRow {
  return {
    id: input.id,
    quantity: input.quantity,
    active: input.active ?? true,
    product: {
      id: `p-${input.id}`,
      sku: input.sku,
      name: input.name,
      category: input.category,
      unit: "pcs",
    },
    warehouse: { id: input.warehouseId, name: input.warehouseName },
  };
}

const catalog: StoredRow[] = [
  row({ id: "b", sku: "SKU-2", name: "Beras", category: "Sembako", warehouseId: "kediri", warehouseName: "Kediri", quantity: 0 }),
  row({ id: "a", sku: "SKU-2", name: "Beras", category: "Sembako", warehouseId: "bogor", warehouseName: "Bogor", quantity: 0 }),
  row({ id: "c", sku: "SKU-10", name: "Cabai", category: null, warehouseId: "kediri", warehouseName: "Kediri", quantity: -4 }),
  row({ id: "d", sku: "SKU-10", name: "Cabai", category: null, warehouseId: "depok", warehouseName: "Depok", quantity: 3 }),
  row({ id: "e", sku: "SKU-3", name: "Gula", category: "Sembako", warehouseId: "bogor", warehouseName: "Bogor", quantity: 9 }),
  row({ id: "f", sku: "SKU-1", name: "Kopi Arabica", category: "Minuman", warehouseId: "kediri", warehouseName: "Kediri", quantity: 10 }),
  row({ id: "g", sku: "SKU-4", name: "Teh", category: "Minuman", warehouseId: "depok", warehouseName: "Depok", quantity: 40 }),
  row({ id: "h", sku: "SKU-5", name: "Kopi Robusta", category: "Minuman", warehouseId: "bogor", warehouseName: "Bogor", quantity: 8 }),
  row({ id: "inactive", sku: "SKU-X", name: "Nonaktif", category: "Lain", warehouseId: "kediri", warehouseName: "Kediri", quantity: -1, active: false }),
];

function legacySort(items: InventoryListRow[], sortKey: InventorySortKey, sortDir: InventorySortDir) {
  const copy = [...items];
  copy.sort((a, b) => {
    let cmp = 0;
    switch (sortKey) {
      case "sku": cmp = a.product.sku.localeCompare(b.product.sku); break;
      case "name": cmp = a.product.name.localeCompare(b.product.name); break;
      case "warehouse": cmp = a.warehouse.name.localeCompare(b.warehouse.name); break;
      case "category": cmp = (a.product.category ?? "").localeCompare(b.product.category ?? ""); break;
      case "quantity": cmp = a.quantity - b.quantity; break;
      case "status": cmp = inventoryStatusRank(a.quantity) - inventoryStatusRank(b.quantity); break;
    }
    return sortDir === "asc" ? cmp : -cmp;
  });
  return copy;
}

function matches(row: StoredRow, where: Prisma.InventoryWhereInput): boolean {
  if (Array.isArray(where.AND)) {
    return where.AND.every((part) => matches(row, part as Prisma.InventoryWhereInput));
  }
  if (typeof where.warehouseId === "string" && row.warehouse.id !== where.warehouseId) return false;
  if (where.id && typeof where.id === "object" && "in" in where.id && Array.isArray(where.id.in)) {
    if (!where.id.in.includes(row.id)) return false;
  }
  if (where.quantity && typeof where.quantity === "object" && "lt" in where.quantity && typeof where.quantity.lt === "number") {
    if (!(row.quantity < where.quantity.lt)) return false;
  }
  if (where.product && typeof where.product === "object") {
    if ("isActive" in where.product && where.product.isActive === true && !row.active) return false;
    if ("OR" in where.product && Array.isArray(where.product.OR)) {
      const needle = where.product.OR.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const sku = "sku" in entry && entry.sku && typeof entry.sku === "object" && "contains" in entry.sku
          ? String(entry.sku.contains)
          : "";
        return sku ? [sku] : [];
      })[0]?.toLowerCase() ?? "";
      if (
        needle
        && !row.product.sku.toLowerCase().includes(needle)
        && !row.product.name.toLowerCase().includes(needle)
      ) return false;
    }
  }
  return true;
}

function flattenSql(sql: Prisma.Sql): { text: string; values: unknown[] } {
  return { text: sql.text, values: [...sql.values] };
}

function appliedSort(orderBy: Prisma.InventoryOrderByWithRelationInput[]) {
  const first = orderBy[0] ?? {};
  if ("quantity" in first && (first.quantity === "asc" || first.quantity === "desc")) {
    return { key: "quantity" as const, dir: first.quantity };
  }
  if ("warehouse" in first && first.warehouse && typeof first.warehouse === "object" && "name" in first.warehouse) {
    const name = first.warehouse.name;
    if (name === "asc" || name === "desc") return { key: "warehouse" as const, dir: name };
  }
  if ("product" in first && first.product && typeof first.product === "object") {
    const product = first.product;
    if ("sku" in product && (product.sku === "asc" || product.sku === "desc")) {
      return { key: "sku" as const, dir: product.sku };
    }
    if ("name" in product && (product.name === "asc" || product.name === "desc")) {
      return { key: "name" as const, dir: product.name };
    }
    if ("category" in product && product.category && typeof product.category === "object" && "sort" in product.category) {
      const sort = product.category.sort;
      if (sort === "asc" || sort === "desc") return { key: "category" as const, dir: sort };
    }
  }
  throw new Error(`orderBy tidak dikenal: ${JSON.stringify(orderBy)}`);
}

function createDb(source: StoredRow[]) {
  const calls: {
    findMany: Array<Parameters<InventoryListDb["inventory"]["findMany"]>[0]>;
    raw: Prisma.Sql[];
  } = { findMany: [], raw: [] };

  const db: InventoryListDb = {
    inventory: {
      async count({ where }) {
        return source.filter((item) => matches(item, where)).length;
      },
      async findMany(args) {
        calls.findMany.push(args);
        let rows = source.filter((item) => matches(item, args.where));
        if (Array.isArray(args.orderBy)) {
          const sort = appliedSort(args.orderBy);
          rows = [...rows].sort((a, b) => compareInventoryRows(a, b, sort.key, sort.dir));
        }
        const skip = args.skip ?? 0;
        const take = args.take ?? rows.length;
        return rows.slice(skip, skip + take).map((item) => ({
          id: item.id,
          quantity: item.quantity,
          product: item.product,
          warehouse: item.warehouse,
        }));
      },
    },
    async $queryRaw<T>(query: Prisma.Sql): Promise<T> {
      calls.raw.push(query);
      const flat = flattenSql(query);
      const text = flat.text.replace(/\s+/g, " ");
      assert.match(
        text,
        /CASE WHEN i\.quantity = 0 THEN 0 WHEN i\.quantity < 10 THEN 1 ELSE 2 END (ASC|DESC)/,
      );
      const sortDir: InventorySortDir = /END ASC/.test(text) ? "asc" : "desc";
      const values = [...flat.values];
      let warehouseId: string | null = null;
      let search = "";
      if (text.includes('i."warehouseId"')) warehouseId = String(values.shift());
      if (text.includes("ILIKE")) {
        const pattern = String(values.shift());
        values.shift();
        search = pattern.replaceAll("%", "");
      }
      const limit = Number(values.shift());
      const offset = Number(values.shift());
      const where = inventoryWhere(warehouseId, search);
      const sorted = source
        .filter((item) => matches(item, where))
        .sort((a, b) => compareInventoryRows(a, b, "status", sortDir));
      return sorted.slice(offset, offset + limit).map((item) => ({ id: item.id })) as T;
    },
  };

  return { db, calls };
}

function request(path: string) {
  return new NextRequest(`https://stockpilot.test${path}`);
}

async function getJson(path: string, source = catalog) {
  const { db, calls } = createDb(source);
  const response = await inventoryResponse(request(path), {
    getAccess: async () => owner,
    db,
  });
  const body: unknown = await response.json();
  return { response, body, calls };
}

test("rank status sama dengan rumus klien lama", () => {
  assert.equal(inventoryStatusRank(0), 0);
  assert.equal(inventoryStatusRank(-4), 1);
  assert.equal(inventoryStatusRank(9), 1);
  assert.equal(inventoryStatusRank(10), 2);
  assert.equal(inventoryStatusRank(40), 2);
});

test("sort tiap key asc/desc sama dengan comparator klien yang stabil", () => {
  const keys: InventorySortKey[] = ["sku", "name", "warehouse", "category", "quantity", "status"];
  const dirs: InventorySortDir[] = ["asc", "desc"];
  const active = catalog.filter((item) => item.active);
  const presorted = [...active].sort((a, b) => a.product.name.localeCompare(b.product.name) || a.id.localeCompare(b.id));
  for (const key of keys) {
    for (const dir of dirs) {
      const legacy = legacySort(presorted, key, dir).map((item) => item.id);
      const next = [...active].sort((a, b) => compareInventoryRows(a, b, key, dir)).map((item) => item.id);
      assert.deepEqual(next, legacy, `${key} ${dir}`);
    }
  }
});

test("halaman paginated hanya mengambil 50 baris dan default quantity desc", async () => {
  const many = Array.from({ length: 120 }, (_, index) => row({
    id: `id-${String(index).padStart(3, "0")}`,
    sku: `SKU-${String(index).padStart(3, "0")}`,
    name: `Produk ${String(index).padStart(3, "0")}`,
    category: index % 2 === 0 ? "Genap" : null,
    warehouseId: index % 3 === 0 ? "kediri" : "bogor",
    warehouseName: index % 3 === 0 ? "Kediri" : "Bogor",
    quantity: index - 5,
  }));
  const { body, calls } = await getJson("/api/inventory?page=1&limit=50", many);
  assert.ok(body && typeof body === "object" && !Array.isArray(body));
  const page = body as { data: InventoryListRow[]; total: number; page: number; limit: number; totalPages: number; negativeCount: number };
  assert.equal(calls.findMany.length, 1);
  assert.equal(calls.findMany[0]?.take, DEFAULT_PAGE_SIZE);
  assert.equal(calls.findMany[0]?.skip, 0);
  assert.equal(calls.raw.length, 0);
  assert.deepEqual(calls.findMany[0]?.orderBy, inventoryOrderBy("quantity", "desc"));
  assert.equal(page.data.length, 50);
  assert.equal(page.total, 120);
  assert.equal(page.page, 1);
  assert.equal(page.limit, 50);
  assert.equal(page.totalPages, 3);
  assert.equal(page.negativeCount, many.filter((item) => item.quantity < 0).length);
  const expected = [...many].sort((a, b) => compareInventoryRows(a, b, "quantity", "desc")).slice(0, 50).map((item) => item.id);
  assert.deepEqual(page.data.map((item) => item.id), expected);
});

test("sort server tiap key asc dan desc mengembalikan urutan yang sama", async () => {
  const keys: Array<Exclude<InventorySortKey, "status">> = ["sku", "name", "warehouse", "category", "quantity"];
  for (const key of keys) {
    for (const dir of ["asc", "desc"] as const) {
      const { body, calls } = await getJson(`/api/inventory?page=1&limit=50&sortKey=${key}&sortDir=${dir}`);
      const page = body as { data: InventoryListRow[] };
      assert.deepEqual(calls.findMany.at(-1)?.orderBy, inventoryOrderBy(key, dir));
      const expected = catalog
        .filter((item) => item.active)
        .sort((a, b) => compareInventoryRows(a, b, key, dir))
        .map((item) => item.id);
      assert.deepEqual(page.data.map((item) => item.id), expected, `${key} ${dir}`);
    }
  }
});

test("sort status asc dan desc lewat SQL, lalu urutan id dipertahankan", async () => {
  for (const dir of ["asc", "desc"] as const) {
    const { body, calls } = await getJson(`/api/inventory?page=1&limit=50&sortKey=status&sortDir=${dir}`);
    const page = body as { data: InventoryListRow[]; total: number; negativeCount: number };
    assert.equal(calls.raw.length, 1);
    assert.equal(calls.findMany.length, 1);
    assert.equal(calls.findMany[0]?.take, undefined);
    const idFilter = calls.findMany[0]?.where.id;
    assert.ok(idFilter && typeof idFilter === "object" && "in" in idFilter);
    assert.equal(Array.isArray(idFilter.in) ? idFilter.in.length : 0, catalog.filter((item) => item.active).length);
    const expected = catalog
      .filter((item) => item.active)
      .sort((a, b) => compareInventoryRows(a, b, "status", dir))
      .map((item) => item.id);
    assert.deepEqual(page.data.map((item) => item.id), expected, `status ${dir}`);
    assert.equal(page.total, catalog.filter((item) => item.active).length);
    assert.equal(page.negativeCount, catalog.filter((item) => item.active && item.quantity < 0).length);
  }
});

test("halaman terakhir parsial dan page di luar range ter-clamp", async () => {
  const many = Array.from({ length: 105 }, (_, index) => row({
    id: `p-${String(index).padStart(3, "0")}`,
    sku: `S-${index}`,
    name: `Nama ${String(index).padStart(3, "0")}`,
    category: "Umum",
    warehouseId: "kediri",
    warehouseName: "Kediri",
    quantity: index,
  }));
  const last = await getJson("/api/inventory?page=3&limit=50&sortKey=name&sortDir=asc", many);
  const lastBody = last.body as { data: InventoryListRow[]; page: number; total: number; totalPages: number };
  assert.equal(last.calls.findMany[0]?.skip, 100);
  assert.equal(last.calls.findMany[0]?.take, 50);
  assert.equal(lastBody.data.length, 5);
  assert.equal(lastBody.page, 3);
  assert.equal(lastBody.total, 105);
  assert.equal(lastBody.totalPages, 3);

  const clamped = await getJson("/api/inventory?page=99&limit=50&sortKey=quantity&sortDir=asc", many);
  const clampedBody = clamped.body as { data: InventoryListRow[]; page: number; limit: number };
  assert.equal(clamped.calls.findMany[0]?.skip, 100);
  assert.equal(clamped.calls.findMany[0]?.take, 50);
  assert.equal(clampedBody.page, 3);
  assert.equal(clampedBody.limit, 50);
  assert.equal(clampedBody.data.length, 5);
  const expected = [...many].sort((a, b) => compareInventoryRows(a, b, "quantity", "asc")).slice(100).map((item) => item.id);
  assert.deepEqual(clampedBody.data.map((item) => item.id), expected);
});

test("page tidak valid dan hasil kosong tetap halaman satu", async () => {
  const { body, calls } = await getJson("/api/inventory?page=abc&limit=50&search=tidak-ada");
  const page = body as { data: InventoryListRow[]; page: number; total: number; totalPages: number; negativeCount: number };
  assert.equal(calls.findMany[0]?.skip, 0);
  assert.equal(page.page, 1);
  assert.equal(page.total, 0);
  assert.equal(page.totalPages, 1);
  assert.equal(page.negativeCount, 0);
  assert.deepEqual(page.data, []);
});

test("search dan gudang memfilter total, negativeCount, dan baris", async () => {
  const { body, calls } = await getJson("/api/inventory?page=1&limit=50&warehouseId=kediri&search=Kopi&sortKey=name&sortDir=asc");
  const page = body as { data: InventoryListRow[]; total: number; negativeCount: number };
  assert.deepEqual(calls.findMany[0]?.where, inventoryWhere("kediri", "Kopi"));
  assert.equal(page.total, 1);
  assert.equal(page.negativeCount, 0);
  assert.deepEqual(page.data.map((item) => item.product.sku), ["SKU-1"]);

  const status = await getJson("/api/inventory?page=1&limit=50&warehouseId=kediri&search=Cabai&sortKey=status&sortDir=asc");
  const statusBody = status.body as { data: InventoryListRow[]; total: number; negativeCount: number };
  assert.equal(status.calls.raw.length, 1);
  const flat = flattenSql(status.calls.raw[0] as Prisma.Sql);
  assert.ok(flat.values.includes("kediri"));
  assert.ok(flat.values.includes("%Cabai%"));
  assert.equal(statusBody.total, 1);
  assert.equal(statusBody.negativeCount, 1);
  assert.equal(statusBody.data[0]?.quantity, -4);
});

test("sortKey tidak dikenal jatuh ke quantity desc dan limit dibatasi", async () => {
  const { calls } = await getJson("/api/inventory?page=1&sortKey=hpp&sortDir=sideways");
  assert.equal(calls.findMany[0]?.take, DEFAULT_PAGE_SIZE);
  assert.deepEqual(calls.findMany[0]?.orderBy, inventoryOrderBy("quantity", "desc"));

  const capped = await getJson("/api/inventory?page=1&limit=9999&sortKey=sku&sortDir=asc");
  assert.equal(capped.calls.findMany[0]?.take, INVENTORY_MAX_PAGE_SIZE);
});

test("tanpa page dan limit tetap array penuh, termasuk saat ada sortKey", async () => {
  const { response, body, calls } = await getJson("/api/inventory?warehouseId=bogor&search=Kopi&sortKey=quantity&sortDir=asc");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(Array.isArray(body), true);
  const rows = body as InventoryListRow[];
  assert.equal(calls.raw.length, 0);
  assert.equal(calls.findMany.length, 1);
  assert.equal(calls.findMany[0]?.skip, undefined);
  assert.equal(calls.findMany[0]?.take, undefined);
  assert.deepEqual(calls.findMany[0]?.orderBy, { product: { name: "asc" } });
  assert.deepEqual(calls.findMany[0]?.where, inventoryWhere("bogor", "Kopi"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.product.sku, "SKU-5");
  assert.equal(rows[0]?.warehouse.id, "bogor");
  assert.equal("quantity" in rows[0] && "product" in rows[0] && "warehouse" in rows[0], true);
});

test("tanpa sesi ditolak dan kegagalan database mengembalikan array kosong", async () => {
  const denied = await inventoryResponse(request("/api/inventory?page=1"), {
    getAccess: async () => null,
    db: createDb(catalog).db,
  });
  assert.equal(denied.status, 401);
  assert.deepEqual(await denied.json(), { error: "Unauthorized" });

  const failing = createDb(catalog);
  failing.db.inventory.count = async () => {
    throw new Error("db down");
  };
  const error = await inventoryResponse(request("/api/inventory?page=1"), {
    getAccess: async () => owner,
    db: failing.db,
  });
  assert.equal(error.status, 503);
  assert.deepEqual(await error.json(), []);
});

test("GET mendelegasikan ke inventoryResponse dan UI meminta 50 baris", () => {
  assert.match(GET.toString(), /inventoryResponse\(request/);
  const page = readFileSync(new URL("../app/(app)/inventory/page.tsx", import.meta.url), "utf8");
  assert.match(page, /limit: String\(DEFAULT_PAGE_SIZE\)/);
  assert.match(page, /itemLabel="produk"/);
  assert.match(page, /params\.set\("page", String\(page\)\)/);
  const transfer = readFileSync(new URL("../app/(app)/transfer-stok/page.tsx", import.meta.url), "utf8");
  assert.match(transfer, /\/api\/inventory\?warehouseId=/);
  assert.doesNotMatch(transfer, /[?&]page=/);
});

test("loadInventoryList melempar supaya route bisa memetakan 503", async () => {
  const { db } = createDb(catalog);
  db.inventory.count = async () => {
    throw new Error("db down");
  };
  await assert.rejects(() => loadInventoryList(db, new URLSearchParams("page=1")));
});
