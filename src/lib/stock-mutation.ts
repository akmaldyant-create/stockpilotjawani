import { prisma } from "@/lib/prisma";

/**
 * Record stock outflow (barang keluar dari gudang).
 * Called when: Scalev shipped, Shopee shipped.
 * Updates StockMutation.outQty and decrements Inventory.
 */
export async function recordOutflow(
  productId: string,
  warehouseId: string,
  date: Date,
  qty: number
) {
  if (qty <= 0) return;

  const normalizedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  await prisma.$transaction([
    prisma.stockMutation.upsert({
      where: {
        productId_warehouseId_date: { productId, warehouseId, date: normalizedDate },
      },
      create: { productId, warehouseId, date: normalizedDate, outQty: qty },
      update: { outQty: { increment: qty } },
    }),
    prisma.inventory.upsert({
      where: {
        productId_warehouseId: { productId, warehouseId },
      },
      create: { productId, warehouseId, quantity: -qty },
      update: { quantity: { decrement: qty } },
    }),
  ]);
}

/**
 * Record stock inflow (barang masuk ke gudang).
 * Called when: PO received, return from customer.
 * Updates StockMutation AND increments Inventory.
 */
export async function recordInflow(
  productId: string,
  warehouseId: string,
  date: Date,
  qty: number
) {
  if (qty <= 0) return;

  const normalizedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  await prisma.$transaction([
    prisma.stockMutation.upsert({
      where: {
        productId_warehouseId_date: { productId, warehouseId, date: normalizedDate },
      },
      create: { productId, warehouseId, date: normalizedDate, inQty: qty },
      update: { inQty: { increment: qty } },
    }),
    prisma.inventory.upsert({
      where: {
        productId_warehouseId: { productId, warehouseId },
      },
      create: { productId, warehouseId, quantity: qty },
      update: { quantity: { increment: qty } },
    }),
  ]);
}

/**
 * Map origin string from Scalev to warehouse name.
 */
export function parseOriginToWarehouse(origin: string): string | null {
  const upper = (origin ?? "").toUpperCase();
  if (upper.includes("KEDIRI")) return "Kediri";
  if (upper.includes("BOGOR")) return "Bogor";
  if (upper.includes("DEPOK")) return "Depok";
  return null;
}
