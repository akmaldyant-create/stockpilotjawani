import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { ColumnTypeEnum } from "@prisma/driver-adapter-utils";
import { dbContext } from "@/lib/prisma";
import { calculateRopV4, currentWibMidnightUtc } from "./calculate-rop";
import { getCachedRopSnapshot, invalidateRopCache } from "./rop-cache";

const PRODUCT_COUNT = 3_741;
const RECEIVED_PO_COUNT = 1_426;
const RECEIVED_PO_ITEM_COUNT = 2_023;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

type Recorded = {
  sql: string;
  params: number;
  sqlBytes: number;
  paramBytes: number;
  total: number;
};

type QueryHandler = (query: { sql: string; args: readonly unknown[] }) => {
  columnNames: string[];
  columnTypes: (typeof ColumnTypeEnum)[keyof typeof ColumnTypeEnum][];
  rows: unknown[][];
};

function longId(prefix: string, index: number): string {
  return `${prefix}${String(index).padStart(24, "0")}`;
}

function selectedColumns(sql: string): string[] {
  const match = sql.match(/^SELECT\s+(?:DISTINCT\s+)?([\s\S]+?)\s+FROM\s/i);
  if (!match?.[1]) return [];
  return match[1].split(",").map((part) => {
    const asMatch = part.match(/\s+AS\s+"([^"]+)"/i);
    if (asMatch?.[1]) return asMatch[1];
    const names = [...part.matchAll(/"([^"]+)"/g)].map((found) => found[1]);
    return names[names.length - 1] ?? "col";
  });
}

function rootTable(sql: string): string {
  return sql.match(/FROM\s+"public"\."([^"]+)"/)?.[1] ?? "";
}

function columnType(name: string): (typeof ColumnTypeEnum)[keyof typeof ColumnTypeEnum] {
  if (
    ["leadTimeDays", "safetyStock", "quantity", "damagedQty", "receivedQty", "approvedQty"].includes(name)
    || name.startsWith("_sum")
  ) {
    return ColumnTypeEnum.Int32;
  }
  if (["manualHpp", "initialHpp", "buyPrice", "adjustedPrice", "totalInvoice", "hpp"].includes(name)) {
    return ColumnTypeEnum.Double;
  }
  if (["isActive", "isConsumable", "reorderEnabled"].includes(name)) return ColumnTypeEnum.Boolean;
  if (
    name === "date"
    || name === "firstReceivedDate"
    || name.endsWith("At")
    || name.endsWith("Date")
    || name.startsWith("_min")
  ) {
    return ColumnTypeEnum.DateTime;
  }
  return ColumnTypeEnum.Text;
}

function paramBytes(args: readonly unknown[]): number {
  let total = 0;
  for (const arg of args) {
    if (typeof arg === "string") total += Buffer.byteLength(arg);
    else if (typeof arg === "number") total += 8;
    else if (typeof arg === "boolean") total += 1;
    else if (typeof arg === "bigint") total += Buffer.byteLength(arg.toString());
    else if (arg instanceof Date) total += 24;
    else if (arg == null) total += 0;
    else total += Buffer.byteLength(String(arg));
  }
  return total;
}

function createMockClient(handler: QueryHandler) {
  const records: Recorded[] = [];
  const queryable = {
    provider: "postgres" as const,
    adapterName: "rop-v4-recorder",
    getConnectionInfo() {
      return { supportsRelationJoins: true };
    },
    async queryRaw(query: { sql: string; args: readonly unknown[] }) {
      const sqlBytes = Buffer.byteLength(query.sql);
      const bytes = paramBytes(query.args);
      records.push({
        sql: query.sql,
        params: query.args.length,
        sqlBytes,
        paramBytes: bytes,
        total: sqlBytes + bytes,
      });
      return handler(query);
    },
    async executeRaw() {
      return 0;
    },
    async executeScript() {
      return undefined;
    },
    async startTransaction() {
      return {
        ...queryable,
        options: { usePhantomQuery: false },
        async commit() {
          return undefined;
        },
        async rollback() {
          return undefined;
        },
      };
    },
    async dispose() {
      return undefined;
    },
  };

  const client = new PrismaClient({
    adapter: {
      provider: "postgres",
      adapterName: "rop-v4-recorder",
      connect: async () => queryable,
    },
  });

  return { client, records };
}

function withoutGacorEnv<T>(fn: () => Promise<T>): Promise<T> {
  const prevUrl = process.env.GACOR_BASE_URL;
  const prevToken = process.env.GACOR_ROP_SIGNALS_TOKEN;
  delete process.env.GACOR_BASE_URL;
  delete process.env.GACOR_ROP_SIGNALS_TOKEN;
  return fn().finally(() => {
    if (prevUrl !== undefined) process.env.GACOR_BASE_URL = prevUrl;
    if (prevToken !== undefined) process.env.GACOR_ROP_SIGNALS_TOKEN = prevToken;
  });
}

function scaleCell(table: string, column: string, index: number): unknown {
  if (column === "id") {
    if (table === "Product") return longId("p", index);
    if (table === "PurchaseOrder") return longId("o", index);
    if (table === "Warehouse") return longId("w", index);
    return longId("x", index);
  }
  if (column === "productId") return longId("p", index % PRODUCT_COUNT);
  if (column === "purchaseOrderId") return longId("o", index % RECEIVED_PO_COUNT);
  if (column === "warehouseId") return longId("w", 0);
  if (column === "sku") return `SKU-${index}`;
  if (column === "name") return table === "Warehouse" ? "Kediri" : `Produk ${String(index).padStart(5, "0")}`;
  if (column === "unit") return "pcs";
  if (column === "category" || column === "parentSku") return null;
  if (column === "leadTimeDays" || column === "quantity") return 5;
  if (column === "reorderEnabled") return true;
  if (column === "isConsumable") return false;
  if (column === "orderDate") return "2026-11-01T00:00:00.000Z";
  if (column === "receivedDate" || column === "createdAt" || column === "date") {
    return "2026-11-10T00:00:00.000Z";
  }
  return null;
}

test("calculateRopV4 tetap di bawah 1000 parameter pada 3741 produk dan 1426 PO", { timeout: 60_000 }, async () => {
  const { client, records } = createMockClient(({ sql }) => {
    const columns = selectedColumns(sql);
    const table = rootTable(sql);

    if (sql.includes('"firstReceivedDate"')) {
      return {
        columnNames: ["productId", "firstReceivedDate"],
        columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.DateTime],
        rows: [],
      };
    }
    if (sql.includes("PERCENTILE_CONT")) {
      return {
        columnNames: ["productId", "p50", "p75", "p90"],
        columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.Double, ColumnTypeEnum.Double, ColumnTypeEnum.Double],
        rows: [],
      };
    }
    if (/SELECT DISTINCT "date"/i.test(sql)) {
      return {
        columnNames: ["date"],
        columnTypes: [ColumnTypeEnum.DateTime],
        rows: [],
      };
    }

    let count = 0;
    if (/GROUP BY/i.test(sql)) count = 0;
    else if (table === "Product") count = PRODUCT_COUNT;
    else if (table === "PurchaseOrder") count = RECEIVED_PO_COUNT;
    else if (table === "PurchaseOrderItem") count = RECEIVED_PO_ITEM_COUNT;
    else if (table === "Inventory" || table === "Warehouse" || table === "DailySales") count = 1;

    const rows: unknown[][] = [];
    for (let i = 0; i < count; i += 1) {
      rows.push(columns.map((col) => scaleCell(table, col, i)));
    }

    return {
      columnNames: columns,
      columnTypes: columns.map((col) => columnType(col)),
      rows,
    };
  });

  try {
    const result = await withoutGacorEnv(() =>
      dbContext.run(client, () => calculateRopV4()),
    );

    assert.equal(result.items.length, PRODUCT_COUNT);
    assert.ok(records.length >= 10);

    for (const record of records) {
      assert.ok(
        record.params <= 10,
        `Pernyataan memakai ${record.params} parameter: ${record.sql.slice(0, 180)}`,
      );
      assert.ok(
        record.total < 2_000,
        `Pernyataan terlalu besar (${record.total} byte): ${record.sql.slice(0, 180)}`,
      );
    }
  } finally {
    await client.$disconnect();
  }
});

test("calculateRopV4 mengelompokkan stok multi-gudang, penjualan, PO, dan lead time aktual dengan benar", async () => {
  const today = currentWibMidnightUtc();
  const daysAgo = (n: number) => new Date(today.getTime() - n * MS_PER_DAY).toISOString();

  const { client } = createMockClient(({ sql, args }) => {
    const columns = selectedColumns(sql);
    const table = rootTable(sql);

    if (sql.includes('"firstReceivedDate"')) {
      return {
        columnNames: ["productId", "firstReceivedDate"],
        columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.DateTime],
        rows: [["prod-1", daysAgo(40)]],
      };
    }
    if (sql.includes("PERCENTILE_CONT")) {
      return {
        columnNames: ["productId", "p50", "p75", "p90"],
        columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.Double, ColumnTypeEnum.Double, ColumnTypeEnum.Double],
        rows: [["prod-1", 5, 5.5, 5.8]],
      };
    }
    if (/SELECT DISTINCT "date"/i.test(sql)) {
      return {
        columnNames: ["date"],
        columnTypes: [ColumnTypeEnum.DateTime],
        rows: [[daysAgo(1)], [daysAgo(2)]],
      };
    }

    if (table === "PurchaseOrderItem" && /GROUP BY/i.test(sql)) {
      const isPending = args.includes("PENDING_APPROVAL");
      const qty = isPending ? 15 : 30;
      const rows = [
        columns.map((c) => (c === "productId" ? "prod-1" : qty)),
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows,
      };
    }

    if (table === "DailySales" && /GROUP BY/i.test(sql)) {
      const rows = [
        columns.map((c) => (c === "productId" ? "prod-1" : daysAgo(25))),
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows,
      };
    }

    if (table === "DailySales") {
      const data = [
        { id: "ds-1", productId: "prod-1", date: daysAgo(1), quantity: 10 },
        { id: "ds-2", productId: "prod-1", date: daysAgo(2), quantity: 20 },
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }

    if (table === "PurchaseOrder") {
      // po-1: 4 hari, po-2: 6 hari (median = 5), po-3: 60 hari (>45, diabaikan), po-missing sengaja tidak ada
      const data = [
        { id: "po-1", orderDate: daysAgo(14), receivedDate: daysAgo(10) },
        { id: "po-2", orderDate: daysAgo(26), receivedDate: daysAgo(20) },
        { id: "po-3", orderDate: daysAgo(80), receivedDate: daysAgo(20) },
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }

    if (table === "PurchaseOrderItem") {
      const data = [
        { id: "poi-1", productId: "prod-1", purchaseOrderId: "po-1" },
        { id: "poi-2", productId: "prod-1", purchaseOrderId: "po-1" }, // duplikat item dalam 1 PO -> dedup
        { id: "poi-3", productId: "prod-1", purchaseOrderId: "po-2" },
        { id: "poi-4", productId: "prod-1", purchaseOrderId: "po-3" }, // >45 hari -> diabaikan
        { id: "poi-5", productId: "prod-1", purchaseOrderId: "po-missing" }, // PO hilang di baca paralel -> skip aman
        { id: "poi-6", productId: "prod-2", purchaseOrderId: "po-1" }, // hanya 1 PO (<2) -> fallback ke leadTimeDays default
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }

    if (table === "Product") {
      const data = [
        {
          id: "prod-1",
          sku: "SKU-1",
          parentSku: "PARENT-1",
          name: "Produk Satu",
          category: "Skincare",
          unit: "pcs",
          isConsumable: false,
          leadTimeDays: 10,
          reorderEnabled: true,
          createdAt: daysAgo(60),
        },
        {
          id: "prod-2",
          sku: "SKU-2",
          parentSku: null,
          name: "Produk Dua",
          category: null,
          unit: "pcs",
          isConsumable: false,
          leadTimeDays: 7,
          reorderEnabled: true,
          createdAt: daysAgo(60),
        },
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }

    if (table === "Warehouse") {
      const data = [
        { id: "wh-kdr", name: "Kediri" },
        { id: "wh-bgr", name: "Bogor" },
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }

    if (table === "Inventory") {
      const data = [
        { id: "inv-1", productId: "prod-1", warehouseId: "wh-kdr", quantity: 40 },
        { id: "inv-2", productId: "prod-1", warehouseId: "wh-bgr", quantity: 12 },
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }

    return { columnNames: columns, columnTypes: columns.map((c) => columnType(c)), rows: [] };
  });

  try {
    const result = await withoutGacorEnv(() =>
      dbContext.run(client, () => calculateRopV4()),
    );

    assert.equal(result.items.length, 2);
    const p1 = result.items.find((i) => i.productId === "prod-1");
    const p2 = result.items.find((i) => i.productId === "prod-2");
    assert.ok(p1);
    assert.ok(p2);

    assert.equal(p1.totalStock, 52);
    assert.deepEqual(p1.stockByWarehouse, [
      { warehouseName: "Kediri", quantity: 40 },
      { warehouseName: "Bogor", quantity: 12 },
    ]);
    assert.equal(p1.poActiveQty, 30);
    assert.equal(p1.poPendingQty, 15);
    assert.equal(p1.effectiveLeadTimeDays, 5); // median dari 4 dan 6 hari
    assert.equal(p1.avg3d, 10); // (10 + 20) / 3
    assert.equal(p1.avg30d, 1); // (10 + 20) / 30
    assert.ok(p1.smartAvg > 0);
    assert.equal(p2.totalStock, 0);
    assert.equal(p2.effectiveLeadTimeDays, 7); // <2 sampel PO -> pakai leadTimeDays produk
    assert.equal(p2.avg3d, 0);
    assert.equal(p2.avg30d, 0);
    assert.equal(p2.smartAvg, 0);
    assert.equal(result.meta.missingSalesDates.length, 12); // 14 hari dikurangi 2 hari yang ada
  } finally {
    await client.$disconnect();
  }
});

test("getCachedRopSnapshot meng-cache hasil dan tidak berbagi promise I/O lintas request", async () => {
  invalidateRopCache();
  let queryCount = 0;

  const createMinimalClient = () =>
    createMockClient(({ sql }) => {
      queryCount += 1;
      const columns = selectedColumns(sql);
      if (sql.includes('"firstReceivedDate"')) {
        return {
          columnNames: ["productId", "firstReceivedDate"],
          columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.DateTime],
          rows: [],
        };
      }
      if (sql.includes("PERCENTILE_CONT")) {
        return {
          columnNames: ["productId", "p50", "p75", "p90"],
          columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.Double, ColumnTypeEnum.Double, ColumnTypeEnum.Double],
          rows: [],
        };
      }
      if (/SELECT DISTINCT "date"/i.test(sql)) {
        return {
          columnNames: ["date"],
          columnTypes: [ColumnTypeEnum.DateTime],
          rows: [],
        };
      }
      if (sql.includes("avg_hpp")) {
        return {
          columnNames: ["id", "hpp"],
          columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.Double],
          rows: [],
        };
      }
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: [],
      };
    });

  const c1 = createMinimalClient();
  const c2 = createMinimalClient();

  try {
    invalidateRopCache();
    await withoutGacorEnv(async () => {
      // Dua panggilan konkuren saat cache kosong: masing-masing harus menjalankan query di context sendiri
      const p1 = dbContext.run(c1.client, () => getCachedRopSnapshot());
      const p2 = dbContext.run(c2.client, () => getCachedRopSnapshot());

      const [r1, r2] = await Promise.all([p1, p2]);
      assert.deepEqual(r1.items, []);
      assert.deepEqual(r2.items, []);
      assert.ok(c1.records.length >= 11, `c1 hanya menjalankan ${c1.records.length} query`);
      assert.ok(c2.records.length >= 11, `c2 hanya menjalankan ${c2.records.length} query`);
      assert.notEqual(r1, r2);
      const queriesAfterConcurrent = queryCount;

      // Panggilan berikutnya dalam TTL 5 menit harus membaca dari cache tanpa query DB baru
      const r3 = await dbContext.run(c1.client, () => getCachedRopSnapshot());
      assert.ok(r3 === r1 || r3 === r2);
      assert.equal(queryCount, queriesAfterConcurrent);

      // invalidateRopCache memaksa muat ulang DB
      invalidateRopCache();
      await dbContext.run(c1.client, () => getCachedRopSnapshot());
      assert.ok(queryCount > queriesAfterConcurrent);
    });
  } finally {
    invalidateRopCache();
    await c1.client.$disconnect();
    await c2.client.$disconnect();
  }
});

test("calculateRopV4 memuat pendingOrderQty dari OutboundOrder PENDING & InputMengantarOrder aktif dengan query datar", async () => {
  const today = currentWibMidnightUtc();
  const daysAgo = (n: number) => new Date(today.getTime() - n * MS_PER_DAY).toISOString();

  const { client, records } = createMockClient(({ sql }) => {
    const columns = selectedColumns(sql);
    const table = rootTable(sql);

    if (sql.includes('"firstReceivedDate"')) {
      return {
        columnNames: ["productId", "firstReceivedDate"],
        columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.DateTime],
        rows: [],
      };
    }
    if (sql.includes("PERCENTILE_CONT")) {
      return {
        columnNames: ["productId", "p50", "p75", "p90"],
        columnTypes: [ColumnTypeEnum.Text, ColumnTypeEnum.Double, ColumnTypeEnum.Double, ColumnTypeEnum.Double],
        rows: [],
      };
    }
    if (/SELECT DISTINCT "date"/i.test(sql)) {
      return {
        columnNames: ["date"],
        columnTypes: [ColumnTypeEnum.DateTime],
        rows: [],
      };
    }
    if (table === "OutboundOrderItem" && /GROUP BY/i.test(sql)) {
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: [columns.map((c) => (c === "productId" ? "prod-1" : 2))],
      };
    }
    if (table === "InputMengantarRun") {
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: [columns.map(() => "run-1")],
      };
    }
    if (table === "OutboundOrder") {
      const data = [{ id: "oo-1", resi: "RESI-1" }];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }
    if (table === "InputMengantarOrder") {
      const data = [
        { id: "imo-1", lineItems: [{ name: "BOTOL SPRAYER - 2 L", qty: 1 }], goodsDesc: "BOTOL SPRAYER - 2 L", quantity: 1, resi: "RESI-1" },
        { id: "imo-2", lineItems: [{ name: "BOTOL SPRAYER - 2 L", qty: 3 }], goodsDesc: "BOTOL SPRAYER - 2 L", quantity: 3, resi: null },
      ];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => (c === "lineItems" ? ColumnTypeEnum.Json : columnType(c))),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }
    if (table === "ScalevMapping" || sql.includes('FROM "ScalevMapping"')) {
      const data = [{ id: "sm-1", itemName: "BOTOL SPRAYER - 2 L", productId: "prod-1", qtyPerOrder: 1 }];
      const cols = sql.includes('FROM "ScalevMapping"') ? ["itemName", "productId", "qtyPerOrder"] : columns;
      return {
        columnNames: cols,
        columnTypes: cols.map((c) => (c === "qtyPerOrder" ? ColumnTypeEnum.Int32 : ColumnTypeEnum.Text)),
        rows: data.map((row) => cols.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }
    if (table === "Product") {
      const data = [{
        id: "prod-1",
        sku: "RMT-BOS-2-L",
        parentSku: "RMT-BOS",
        name: "BOTOL SPRAYER - 2 L",
        category: null,
        unit: "pcs",
        isConsumable: false,
        leadTimeDays: 5,
        reorderEnabled: false,
        createdAt: daysAgo(10),
      }];
      return {
        columnNames: columns,
        columnTypes: columns.map((c) => columnType(c)),
        rows: data.map((row) => columns.map((c) => row[c as keyof typeof row] ?? null)),
      };
    }
    return { columnNames: columns, columnTypes: columns.map((c) => columnType(c)), rows: [] };
  });

  try {
    const result = await withoutGacorEnv(() =>
      dbContext.run(client, () => calculateRopV4()),
    );
    const p1 = result.items.find((i) => i.productId === "prod-1");
    assert.ok(p1);
    assert.equal(p1.pendingOrderQty, 5); // 2 outbound + 3 inputOrder (RESI-1 deduplicated)
    assert.equal(p1.orderQty, 5);
    assert.equal(p1.status, "REORDER");
    for (const record of records) {
      assert.ok(record.params <= 10, `Query melebihi 10 parameter: ${record.sql}`);
      assert.ok(record.total < 2_000, `Query melebihi 2000 byte: ${record.sql}`);
    }
  } finally {
    await client.$disconnect();
  }
});
