import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { ColumnTypeEnum } from "@prisma/driver-adapter-utils";
import { dbContext } from "@/lib/prisma";
import { calculateRop } from "@/lib/rop";
import { loadSupplierPerformance } from "@/lib/supplier-performance-load";

const PRODUCT_COUNT = 3_741;
const PO_COUNT = 3_884;

type Recorded = {
  sql: string;
  params: number;
  sqlBytes: number;
  paramBytes: number;
  total: number;
};

function longId(prefix: string, index: number): string {
  return `${prefix}${String(index).padStart(24, "0")}`;
}

function selectedColumns(sql: string): string[] {
  const match = sql.match(/^SELECT\s+([\s\S]+?)\s+FROM\s/i);
  if (!match?.[1]) return [];
  return match[1].split(",").map((part) => {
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
  if (["manualHpp", "initialHpp", "buyPrice", "adjustedPrice", "totalInvoice"].includes(name)) {
    return ColumnTypeEnum.Double;
  }
  if (["isActive", "isConsumable", "reorderEnabled"].includes(name)) return ColumnTypeEnum.Boolean;
  if (
    name === "date"
    || name.endsWith("At")
    || name.endsWith("Date")
  ) {
    return ColumnTypeEnum.DateTime;
  }
  return ColumnTypeEnum.Text;
}

function cell(table: string, column: string, index: number): unknown {
  if (column === "id") {
    if (table === "Product") return longId("p", index);
    if (table === "PurchaseOrder") return longId("o", index);
    if (table === "Supplier") return longId("s", index);
    if (table === "Warehouse") return longId("w", index);
    return longId("x", index);
  }
  if (column === "productId") return longId("p", index % PRODUCT_COUNT);
  if (column === "supplierId") return longId("s", 0);
  if (column === "purchaseOrderId") return longId("o", index % PO_COUNT);
  if (column === "warehouseId") return longId("w", 0);
  if (column === "sku") return `SKU-${index}`;
  if (column === "name") return table === "Supplier" ? `Supplier ${index}` : `Produk ${String(index).padStart(5, "0")}`;
  if (column === "poNumber") return `PO-${index}`;
  if (column === "unit" || column === "channel") return "pcs";
  if (column === "city") return "Kediri";
  if (column === "status") return "RECEIVED";
  if (
    ["category", "description", "imageUrl", "contact", "shopeeUrl", "note", "address", "parentSku", "sourceSystem", "sourceExternalId"].includes(column)
  ) {
    return null;
  }
  if (["leadTimeDays", "safetyStock", "quantity", "damagedQty", "receivedQty"].includes(column) || column.startsWith("_sum")) {
    return 1;
  }
  if (["manualHpp", "initialHpp", "buyPrice", "adjustedPrice", "totalInvoice"].includes(column)) return null;
  if (column === "isActive" || column === "reorderEnabled") return true;
  if (column === "isConsumable") return false;
  if (column === "date" || column.endsWith("At") || column.endsWith("Date")) return "2026-11-01T00:00:00.000Z";
  return null;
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

function rowCountFor(sql: string, table: string): number {
  if (/GROUP BY/i.test(sql)) return 0;
  if (table === "Product") return PRODUCT_COUNT;
  if (table === "PurchaseOrder") return PO_COUNT;
  if (table === "Supplier") return 2;
  if (table === "Inventory" || table === "PurchaseOrderItem" || table === "Warehouse" || table === "DailySales") return 1;
  return 0;
}

function createRecordingClient() {
  const records: Recorded[] = [];
  const queryable = {
    provider: "postgres" as const,
    adapterName: "statement-recorder",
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
      const columns = selectedColumns(query.sql);
      const table = rootTable(query.sql);
      const count = rowCountFor(query.sql, table);
      const rows: unknown[][] = [];
      for (let index = 0; index < count; index += 1) {
        rows.push(columns.map((column) => cell(table, column, index)));
      }
      return {
        columnNames: columns,
        columnTypes: columns.map((column) => columnType(column)),
        rows,
      };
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
      adapterName: "statement-recorder",
      connect: async () => queryable,
    },
  });
  return { client, records };
}

function largest(records: Recorded[]): Recorded | undefined {
  return records.reduce<Recorded | undefined>((best, record) => {
    if (!best || record.total > best.total) return record;
    return best;
  }, undefined);
}

function logSize(label: string, records: Recorded[]) {
  const max = largest(records);
  console.log(JSON.stringify({
    label,
    queries: records.length,
    maxParams: max?.params ?? 0,
    maxSqlBytes: max?.sqlBytes ?? 0,
    maxParamBytes: max?.paramBytes ?? 0,
    maxTotalBytes: max?.total ?? 0,
    sqlPreview: max?.sql.slice(0, 160) ?? "",
  }));
}

test("include lama menembus 1000 parameter pada 3741 produk dan 3884 PO", { timeout: 60_000 }, async () => {
  const { client, records } = createRecordingClient();
  try {
    await client.product.findMany({
      where: { isActive: true },
      include: {
        inventory: { include: { warehouse: true } },
        dailySales: { where: { date: { gte: new Date("2026-10-01T00:00:00.000Z") } } },
      },
      orderBy: { name: "asc" },
    });
    logSize("rop-include-lama", records);
    assert.ok(records.some((record) => record.params > 1_000));

    records.length = 0;
    await client.supplier.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        purchaseOrders: {
          where: { status: "RECEIVED" },
          select: {
            id: true,
            poNumber: true,
            orderDate: true,
            receivedDate: true,
            items: {
              select: {
                quantity: true,
                receivedQty: true,
                damagedQty: true,
                product: { select: { sku: true, name: true } },
              },
            },
          },
        },
      },
    });
    logSize("supplier-include-lama", records);
    assert.ok(records.some((record) => record.params > 1_000));
  } finally {
    await client.$disconnect();
  }
});

test("calculateRop dan performa supplier tetap di bawah 1000 parameter", { timeout: 60_000 }, async () => {
  const rop = createRecordingClient();
  const supplier = createRecordingClient();
  try {
    const items = await dbContext.run(rop.client, () => calculateRop());
    logSize("rop-baru", rop.records);
    assert.equal(items.length, PRODUCT_COUNT);
    assert.equal(rop.records.length, 6);
    for (const record of rop.records) {
      assert.ok(record.params <= 1_000, `ROP ${record.params} parameter: ${record.sql.slice(0, 180)}`);
    }
    const ropMax = largest(rop.records);
    assert.ok(ropMax && ropMax.total < 2_000, `pernyataan ROP terbesar ${ropMax?.total} byte`);

    const rows = await dbContext.run(supplier.client, () => loadSupplierPerformance());
    logSize("supplier-baru", supplier.records);
    assert.equal(rows.length, 2);
    assert.equal(supplier.records.length, 4);
    for (const record of supplier.records) {
      assert.ok(record.params <= 1_000, `supplier ${record.params} parameter: ${record.sql.slice(0, 180)}`);
    }
    const supplierMax = largest(supplier.records);
    assert.ok(supplierMax && supplierMax.total < 2_000, `pernyataan supplier terbesar ${supplierMax?.total} byte`);
  } finally {
    await rop.client.$disconnect();
    await supplier.client.$disconnect();
  }
});
