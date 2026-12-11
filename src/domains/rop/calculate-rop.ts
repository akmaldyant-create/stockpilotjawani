import { prisma } from "@/lib/prisma";
import { readAutoRestockSyncState } from "./auto-restock-state";
import { fetchGacorRopSignals, resolveGacorSignalForProduct } from "./gacor-signals";
import { loadPendingOrderQtyByProduct } from "./pending-orders";
import { computeProductRopV4 } from "./rop-v4-engine";
import { loadMissingSalesDates } from "./sales-health";
import type { AutoRestockSyncState, RopResult } from "./types";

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
    leadTimePercentiles,
    products,
    inventoryRows,
    warehouses,
    salesRows,
    consumableOutRows,
    firstConsumableOutRows,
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
    prisma.$queryRaw<{ productId: string; p50: number; p75: number; p90: number }[]>`
      WITH samples AS (
        SELECT DISTINCT
          poi."productId",
          po."id" AS "purchaseOrderId",
          EXTRACT(EPOCH FROM (po."receivedDate" - po."orderDate")) / 86400.0 AS diff_days
        FROM "PurchaseOrderItem" poi
        JOIN "PurchaseOrder" po ON po."id" = poi."purchaseOrderId"
        WHERE po."status" = 'RECEIVED'
          AND po."receivedDate" IS NOT NULL
          AND po."orderDate" >= ${ninetyDaysAgo}
      )
      SELECT
        "productId",
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY diff_days)::float AS p50,
        PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY diff_days)::float AS p75,
        PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY diff_days)::float AS p90
      FROM samples
      WHERE diff_days >= 0 AND diff_days <= 45
      GROUP BY "productId"
      HAVING COUNT(*) >= 2
    `,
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
        isConsumable: true,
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
    prisma.stockMutation.groupBy({
      by: ["productId", "date"],
      where: {
        product: { isActive: true, isConsumable: true },
        date: { gte: thirtyDaysAgo },
        outQty: { gt: 0 },
      },
      _sum: { outQty: true },
    }),
    prisma.stockMutation.groupBy({
      by: ["productId"],
      where: {
        product: { isActive: true, isConsumable: true },
        outQty: { gt: 0 },
      },
      _min: { date: true },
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

  // Persentil lead time aktual per produk sudah diagregasi langsung di Postgres
  // dari PO diterima 90 hari (dedup per PO, min 2 PO, rentang 0-45 hari).
  const actualLtByProduct = new Map<string, number>();
  const actualLtP75ByProduct = new Map<string, number>();
  const actualLtP90ByProduct = new Map<string, number>();
  for (const row of leadTimePercentiles) {
    actualLtByProduct.set(row.productId, row.p50);
    actualLtP75ByProduct.set(row.productId, row.p75);
    actualLtP90ByProduct.set(row.productId, row.p90);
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

  const consumableOutByProduct = new Map<string, { date: Date; quantity: number }[]>();
  for (const row of consumableOutRows) {
    const entry = { date: row.date, quantity: row._sum.outQty ?? 0 };
    const list = consumableOutByProduct.get(row.productId);
    if (list) list.push(entry);
    else consumableOutByProduct.set(row.productId, [entry]);
  }
  const firstConsumableByProduct = new Map(
    firstConsumableOutRows.map((row) => [row.productId, row._min.date ?? null]),
  );

  const items = products.map((product) => {
    const stockByWarehouse = inventoryByProduct.get(product.id) ?? [];
    const totalStock = stockByWarehouse.reduce((sum, inv) => sum + inv.quantity, 0);
    const gacorSignal = product.isConsumable
      ? null
      : resolveGacorSignalForProduct(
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
        isConsumable: product.isConsumable,
        totalStock,
        stockByWarehouse,
        poActiveQty: poByProduct.get(product.id) ?? 0,
        poPendingQty: pendingByProduct.get(product.id) ?? 0,
        pendingOrderQty: product.isConsumable ? 0 : (pendingOrdersByProduct.get(product.id) ?? 0),
        dailySales30d: product.isConsumable
          ? (consumableOutByProduct.get(product.id) ?? [])
          : (salesByProduct.get(product.id) ?? []),
        firstSaleDate: product.isConsumable
          ? (firstConsumableByProduct.get(product.id) ?? null)
          : (firstSaleByProduct.get(product.id) ?? null),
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
