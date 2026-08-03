import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

type InventorySetRow = { productId: string; physicalQty: number };
type InventoryDeltaRow = { productId: string; quantityDelta: number };
type SnapshotRow = { productId: string; physicalQty: number };

export async function setInventoryQuantities(
  tx: Prisma.TransactionClient,
  warehouseId: string,
  rows: InventorySetRow[]
) {
  if (rows.length === 0) return;
  const values = Prisma.join(rows.map((row) => Prisma.sql`
    (${randomUUID()}, ${row.productId}, ${warehouseId}, ${row.physicalQty})
  `));
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "Inventory" ("id", "productId", "warehouseId", "quantity")
    VALUES ${values}
    ON CONFLICT ("productId", "warehouseId")
    DO UPDATE SET "quantity" = EXCLUDED."quantity"
  `);
}

export async function addInventoryDeltas(
  tx: Prisma.TransactionClient,
  warehouseId: string,
  rows: InventoryDeltaRow[]
) {
  if (rows.length === 0) return;
  const values = Prisma.join(rows.map((row) => Prisma.sql`
    (${randomUUID()}, ${row.productId}, ${warehouseId}, ${row.quantityDelta})
  `));
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "Inventory" ("id", "productId", "warehouseId", "quantity")
    VALUES ${values}
    ON CONFLICT ("productId", "warehouseId")
    DO UPDATE SET "quantity" = "Inventory"."quantity" + EXCLUDED."quantity"
  `);
}

export async function upsertStockSnapshots(
  tx: Prisma.TransactionClient,
  warehouseId: string,
  date: Date,
  rows: SnapshotRow[]
) {
  if (rows.length === 0) return;
  const values = Prisma.join(rows.map((row) => Prisma.sql`
    (${randomUUID()}, ${row.productId}, ${warehouseId}, CAST(${date} AS DATE), ${row.physicalQty})
  `));
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "StockSnapshot" ("id", "productId", "warehouseId", "date", "quantity")
    VALUES ${values}
    ON CONFLICT ("productId", "warehouseId", "date")
    DO UPDATE SET "quantity" = EXCLUDED."quantity"
  `);
}

export async function createAdjustmentMovements(
  tx: Prisma.TransactionClient,
  rows: Array<{
    productId: string;
    warehouseId: string;
    userId: string;
    quantity: number;
    note: string;
    reference: string;
  }>
) {
  if (rows.length === 0) return;
  await tx.stockMovement.createMany({
    data: rows.map((row) => ({
      id: randomUUID(),
      type: "ADJUSTMENT" as const,
      ...row,
    })),
  });
}
