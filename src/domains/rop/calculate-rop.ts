import { prisma } from "@/lib/prisma";
import { readAutoRestockSyncState } from "./auto-restock-state";
import { fetchGacorRopSignals, resolveGacorSignalForProduct } from "./gacor-signals";
import { loadPendingOrderQtyByProduct } from "./pending-orders";
import { computePercentile, computeProductRopV4 } from "./rop-v4-engine";
import { loadMissingSalesDates } from "./sales-health";
import type { AutoRestockSyncState, RopResult } from "./types";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export interface CalculateRopResponse {
  items: RopResult[];
  meta: {
    engine: "rop-v4-hybrid";
    gacorConnected: boolean;
    gacorAsOfDate: string | null;
    generatedAt?: string;
    missingSalesDates: string[];
    autoRestockSync: AutoRestockSyncState | null;
  };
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

  // Jangan muat relasi lewat `include` atau nested `select`. Prisma menyusunnya
  // menjadi `WHERE id IN (...)` ribuan parameter yang diputus driver pg di Workers.
  const [
    gacorResponse,
    activePOs,
    pendingPOs,
    firstSales,
    firstReceivedRows,
    recentReceivedPos,
    recentReceivedPoItems,
    products,
    inventoryRows,
    warehouses,
    salesRows,
    missingSalesDates,
    pendingOrdersByProduct,
    autoRestockSync,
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
    prisma.purchaseOrder.findMany({
      where: {
        status: "RECEIVED",
        receivedDate: { not: null },
        orderDate: { gte: ninetyDaysAgo },
      },
      select: {
        id: true,
        orderDate: true,
        receivedDate: true,
      },
    }),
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
      },
    }),
    prisma.product.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        sku: true,
        parentSku: true,
        name: true,
        category: true,
        unit: true,
        leadTimeDays: true,
        reorderEnabled: true,
        createdAt: true,
      },
    }),
    prisma.inventory.findMany({
      where: { product: { isActive: true } },
      select: {
        productId: true,
        quantity: true,
        warehouseId: true,
      },
    }),
    prisma.warehouse.findMany({
      select: {
        id: true,
        name: true,
      },
    }),
    prisma.dailySales.findMany({
      where: {
        product: { isActive: true },
        date: { gte: thirtyDaysAgo },
      },
      select: {
        productId: true,
        date: true,
        quantity: true,
      },
    }),
    loadMissingSalesDates(14),
    loadPendingOrderQtyByProduct(),
    readAutoRestockSyncState().catch(() => null),
  ]);

  const poByProduct = new Map(activePOs.map((po) => [po.productId, po._sum.quantity ?? 0]));
  const pendingByProduct = new Map(pendingPOs.map((po) => [po.productId, po._sum.quantity ?? 0]));
  const firstSaleByProduct = new Map(firstSales.map((fs) => [fs.productId, fs._min.date ?? null]));
  const firstReceivedByProduct = new Map(
    firstReceivedRows.map((row) => [row.productId, row.firstReceivedDate ?? null]),
  );
  const receivedPoById = new Map(recentReceivedPos.map((po) => [po.id, po]));

  // Hitung median lead time aktual per produk dari PO diterima 90 hari (dedup per PO, min 2 PO)
  const seenPoPerProduct = new Set<string>();
  const ltSamplesByProduct = new Map<string, number[]>();
  for (const row of recentReceivedPoItems) {
    const dedupKey = `${row.productId}:${row.purchaseOrderId}`;
    if (seenPoPerProduct.has(dedupKey)) continue;
    seenPoPerProduct.add(dedupKey);

    const po = receivedPoById.get(row.purchaseOrderId);
    if (!po?.receivedDate) continue;
    const diffDays = (po.receivedDate.getTime() - po.orderDate.getTime()) / MS_PER_DAY;
    if (diffDays >= 0 && diffDays <= 45) {
      const list = ltSamplesByProduct.get(row.productId) ?? [];
      list.push(diffDays);
      ltSamplesByProduct.set(row.productId, list);
    }
  }

  const actualLtByProduct = new Map<string, number>();
  const actualLtP75ByProduct = new Map<string, number>();
  const actualLtP90ByProduct = new Map<string, number>();
  for (const [productId, samples] of ltSamplesByProduct.entries()) {
    if (samples.length >= 2) {
      actualLtByProduct.set(productId, computePercentile(samples, 0.5));
      actualLtP75ByProduct.set(productId, computePercentile(samples, 0.75));
      actualLtP90ByProduct.set(productId, computePercentile(samples, 0.9));
    }
  }

  const warehouseNameById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  const inventoryByProduct = new Map<string, { warehouseName: string; quantity: number }[]>();
  for (const row of inventoryRows) {
    const entry = {
      warehouseName: warehouseNameById.get(row.warehouseId) ?? "",
      quantity: row.quantity,
    };
    const list = inventoryByProduct.get(row.productId);
    if (list) list.push(entry);
    else inventoryByProduct.set(row.productId, [entry]);
  }

  const salesByProduct = new Map<string, { date: Date; quantity: number }[]>();
  for (const row of salesRows) {
    const entry = { date: row.date, quantity: row.quantity };
    const list = salesByProduct.get(row.productId);
    if (list) list.push(entry);
    else salesByProduct.set(row.productId, [entry]);
  }

  const items = products.map((product) => {
    const stockByWarehouse = inventoryByProduct.get(product.id) ?? [];
    const totalStock = stockByWarehouse.reduce((sum, inv) => sum + inv.quantity, 0);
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
        actualLeadTimeP75Days: actualLtP75ByProduct.get(product.id) ?? null,
        actualLeadTimeP90Days: actualLtP90ByProduct.get(product.id) ?? null,
        reorderEnabled: product.reorderEnabled,
        totalStock,
        stockByWarehouse,
        poActiveQty: poByProduct.get(product.id) ?? 0,
        poPendingQty: pendingByProduct.get(product.id) ?? 0,
        pendingOrderQty: pendingOrdersByProduct.get(product.id) ?? 0,
        dailySales30d: salesByProduct.get(product.id) ?? [],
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
      generatedAt: new Date().toISOString(),
      missingSalesDates,
      autoRestockSync,
    },
  };
}
