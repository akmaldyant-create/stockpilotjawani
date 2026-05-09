import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

/**
 * Prisma transaction client (subset dari PrismaClient yang available di dalam $transaction).
 */
type TxClient = Prisma.TransactionClient;

/**
 * Record stock outflow (barang keluar dari gudang).
 * Called when: Scalev shipped, Shopee shipped, packing scan keluar.
 * Updates StockMutation.outQty and decrements Inventory.
 *
 * Kalau dipanggil dalam outer transaction, pass `tx` parameter biar tergabung
 * jadi 1 unit atomic. Kalau standalone (tanpa tx), pakai $transaction internal.
 */
export async function recordOutflow(
  productId: string,
  warehouseId: string,
  date: Date,
  qty: number,
  tx?: TxClient
) {
  if (qty <= 0) return;

  const normalizedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  if (tx) {
    // Dijalankan di dalam outer transaction — tx sudah handle atomicity.
    await tx.stockMutation.upsert({
      where: {
        productId_warehouseId_date: { productId, warehouseId, date: normalizedDate },
      },
      create: { productId, warehouseId, date: normalizedDate, outQty: qty },
      update: { outQty: { increment: qty } },
    });
    await tx.inventory.upsert({
      where: { productId_warehouseId: { productId, warehouseId } },
      create: { productId, warehouseId, quantity: -qty },
      update: { quantity: { decrement: qty } },
    });
    return;
  }

  // Standalone: bikin transaction internal sendiri (backward compatible).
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
 *
 * Kalau dipanggil dalam outer transaction, pass `tx` parameter biar tergabung
 * jadi 1 unit atomic. Kalau standalone (tanpa tx), pakai $transaction internal.
 */
export async function recordInflow(
  productId: string,
  warehouseId: string,
  date: Date,
  qty: number,
  tx?: TxClient
) {
  if (qty <= 0) return;

  const normalizedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  if (tx) {
    await tx.stockMutation.upsert({
      where: {
        productId_warehouseId_date: { productId, warehouseId, date: normalizedDate },
      },
      create: { productId, warehouseId, date: normalizedDate, inQty: qty },
      update: { inQty: { increment: qty } },
    });
    await tx.inventory.upsert({
      where: { productId_warehouseId: { productId, warehouseId } },
      create: { productId, warehouseId, quantity: qty },
      update: { quantity: { increment: qty } },
    });
    return;
  }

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
