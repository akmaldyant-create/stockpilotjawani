import { prisma } from "@/lib/prisma";
import { fetchGacorRopSignals, resolveGacorSignalForProduct } from "./gacor-signals";
import { computeProductRopV4 } from "./rop-v4-engine";
import { loadMissingSalesDates } from "./sales-health";
import type { RopResult } from "./types";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export interface CalculateRopResponse {
  items: RopResult[];
  meta: {
    engine: "rop-v4-hybrid";
    gacorConnected: boolean;
    gacorAsOfDate: string | null;
    missingSalesDates: string[];
  };
}

function computeMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function currentWibMidnightUtc(now: Date = new Date()): Date {
  const wibNow = new Date(now.getTime() + WIB_OFFSET_MS);
  return new Date(Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth(), wibNow.getUTCDate()));
}

export async function calculateRopV4(options?: {
  bypassGacorCache?: boolean;
}): Promise<CalculateRopResponse> {
  const today = currentWibMidnightUtc();

  const thirtyDaysAgo = new Date(today);
  thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30);

  const ninetyDaysAgo = new Date(today);
  ninetyDaysAgo.setUTCDate(ninetyDaysAgo.getUTCDate() - 90);

  const [
    gacorResponse,
    activePOs,
    pendingPOs,
    firstSales,
    firstReceivedRows,
    recentReceivedPoItems,
    products,
    missingSalesDates,
  ] = await Promise.all([
    fetchGacorRopSignals({ bypassCache: options?.bypassGacorCache }),
    prisma.purchaseOrderItem.groupBy({
      by: ["productId"],
      where: { purchaseOrder: { status: { in: ["ORDERED", "PAID"] } } },
      _sum: { quantity: true },
    }),
    prisma.purchaseOrderItem.groupBy({
      by: ["productId"],
      where: { purchaseOrder: { status: { in: ["PENDING_APPROVAL", "APPROVED"] } } },
      _sum: { quantity: true },
    }),
    prisma.dailySales.groupBy({
      by: ["productId"],
      _min: { date: true },
    }),
    prisma.$queryRaw<{ productId: string; firstReceivedDate: Date | null }[]>`
      SELECT poi."productId", MIN(po."receivedDate") AS "firstReceivedDate"
      FROM "PurchaseOrderItem" poi
      JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
      WHERE po.status = 'RECEIVED' AND po."receivedDate" IS NOT NULL
      GROUP BY poi."productId"
    `,
    prisma.purchaseOrderItem.findMany({
      where: {
        purchaseOrder: {
          status: "RECEIVED",
          receivedDate: { not: null },
          orderDate: { gte: ninetyDaysAgo },
        },
      },
      select: {
        productId: true,
        purchaseOrderId: true,
        purchaseOrder: {
          select: { orderDate: true, receivedDate: true },
        },
      },
    }),
    prisma.product.findMany({
      where: { isActive: true },
      include: {
        inventory: { include: { warehouse: true } },
        dailySales: {
          where: { date: { gte: thirtyDaysAgo } },
          select: { date: true, quantity: true },
        },
      },
      orderBy: { name: "asc" },
    }),
    loadMissingSalesDates(14),
  ]);

  const poByProduct = new Map(activePOs.map((po) => [po.productId, po._sum.quantity ?? 0]));
  const pendingByProduct = new Map(pendingPOs.map((po) => [po.productId, po._sum.quantity ?? 0]));
  const firstSaleByProduct = new Map(firstSales.map((fs) => [fs.productId, fs._min.date ?? null]));
  const firstReceivedByProduct = new Map(
    firstReceivedRows.map((row) => [row.productId, row.firstReceivedDate ?? null]),
  );

  // Hitung median lead time aktual per produk dari PO diterima 90 hari (dedup per PO, min 2 PO)
  const seenPoPerProduct = new Set<string>();
  const ltSamplesByProduct = new Map<string, number[]>();
  for (const row of recentReceivedPoItems) {
    const dedupKey = `${row.productId}:${row.purchaseOrderId}`;
    if (seenPoPerProduct.has(dedupKey)) continue;
    seenPoPerProduct.add(dedupKey);

    const receivedDate = row.purchaseOrder.receivedDate;
    if (!receivedDate) continue;
    const diffDays = (receivedDate.getTime() - row.purchaseOrder.orderDate.getTime()) / MS_PER_DAY;
    if (diffDays >= 0 && diffDays <= 45) {
      const list = ltSamplesByProduct.get(row.productId) ?? [];
      list.push(diffDays);
      ltSamplesByProduct.set(row.productId, list);
    }
  }

  const actualLtByProduct = new Map<string, number>();
  for (const [productId, samples] of ltSamplesByProduct.entries()) {
    if (samples.length >= 2) {
      actualLtByProduct.set(productId, computeMedian(samples));
    }
  }

  const items = products.map((product) => {
    const totalStock = product.inventory.reduce((sum, inv) => sum + inv.quantity, 0);
    const gacorSignal = resolveGacorSignalForProduct(
      { parentSku: product.parentSku, sku: product.sku },
      gacorResponse.signals,
    );

    return computeProductRopV4(
      {
        productId: product.id,
        sku: product.sku,
        name: product.name,
        category: product.category,
        unit: product.unit,
        leadTimeDays: product.leadTimeDays,
        actualLeadTimeDays: actualLtByProduct.get(product.id) ?? null,
        reorderEnabled: product.reorderEnabled,
        totalStock,
        stockByWarehouse: product.inventory.map((inv) => ({
          warehouseName: inv.warehouse.name,
          quantity: inv.quantity,
        })),
        poActiveQty: poByProduct.get(product.id) ?? 0,
        poPendingQty: pendingByProduct.get(product.id) ?? 0,
        dailySales30d: product.dailySales,
        firstSaleDate: firstSaleByProduct.get(product.id) ?? null,
        createdAt: product.createdAt,
        firstReceivedDate: firstReceivedByProduct.get(product.id) ?? null,
        gacorSignal,
      },
      today,
    );
  });

  return {
    items,
    meta: {
      engine: "rop-v4-hybrid",
      gacorConnected: gacorResponse.available,
      gacorAsOfDate: gacorResponse.asOfDate,
      missingSalesDates,
    },
  };
}
