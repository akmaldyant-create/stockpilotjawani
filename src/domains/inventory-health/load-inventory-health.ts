import { currentWibMidnightUtc } from "@/domains/rop/calculate-rop";
import { getCachedRopSnapshot } from "@/domains/rop/rop-cache";
import { prisma } from "@/lib/prisma";
import { computeInventoryHealth, normalizeUtcDateToDayMs } from "./health-engine";
import type { HealthPoItemRecord, HealthPoRecord } from "./health-po-metrics";
import type { HealthRangeDays, InventoryHealthResponse } from "./types";

const MS_PER_DAY = 86_400_000;

export async function loadInventoryHealth(options: {
  rangeDays: HealthRangeDays;
  warehouseId?: string | null;
  forceRefresh?: boolean;
}): Promise<InventoryHealthResponse> {
  const rangeDays = options.rangeDays;
  const warehouseId = options.warehouseId && options.warehouseId !== "all" ? options.warehouseId : null;

  const todayDate = currentWibMidnightUtc();
  const todayDayMs = todayDate.getTime();

  const mutationStart = new Date(todayDayMs - (rangeDays + 2) * MS_PER_DAY);
  const sixMonthsBack = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth() - 6, 1));
  const rangeLookbackStart = new Date(todayDayMs - (rangeDays + 95) * MS_PER_DAY);
  const salesStart = sixMonthsBack.getTime() < rangeLookbackStart.getTime()
    ? sixMonthsBack
    : rangeLookbackStart;
  const poStart = new Date(todayDayMs - (rangeDays + 100) * MS_PER_DAY);
  const returnsStart = new Date(todayDayMs - 30 * MS_PER_DAY);

  const [
    ropSnapshot,
    warehouses,
    inventoryRows,
    mutationRows,
    salesGrouped,
    lastSalesGrouped,
    poRows,
    poItemRows,
    suppliers,
    returnRows,
  ] = await Promise.all([
    getCachedRopSnapshot({ forceRefresh: options.forceRefresh }),
    prisma.warehouse.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.inventory.findMany({
      where: warehouseId ? { warehouseId } : undefined,
      select: { productId: true, quantity: true },
    }),
    prisma.stockMutation.findMany({
      where: {
        date: { gte: mutationStart },
        ...(warehouseId ? { warehouseId } : {}),
      },
      select: { productId: true, date: true, inQty: true, outQty: true },
    }),
    prisma.dailySales.groupBy({
      by: ["productId", "date"],
      where: { date: { gte: salesStart } },
      _sum: { quantity: true },
    }),
    prisma.dailySales.groupBy({
      by: ["productId"],
      _max: { date: true },
    }),
    prisma.purchaseOrder.findMany({
      where: {
        status: { not: "CANCELLED" },
        orderDate: { gte: poStart },
        ...(warehouseId ? { warehouseId } : {}),
      },
      select: {
        id: true,
        poNumber: true,
        status: true,
        orderDate: true,
        receivedDate: true,
        supplierId: true,
        warehouseId: true,
        note: true,
        totalInvoice: true,
      },
    }),
    prisma.purchaseOrderItem.findMany({
      where: {
        purchaseOrder: {
          status: { not: "CANCELLED" },
          orderDate: { gte: poStart },
          ...(warehouseId ? { warehouseId } : {}),
        },
      },
      select: {
        purchaseOrderId: true,
        productId: true,
        quantity: true,
        receivedQty: true,
        buyPrice: true,
        adjustedPrice: true,
      },
    }),
    prisma.supplier.findMany({
      select: { id: true, name: true },
    }),
    warehouseId
      ? prisma.$queryRaw<{ productId: string; quantity: number }[]>`
          SELECT rli."productId", SUM(rli.quantity)::int AS quantity
          FROM "ReturnLogItem" rli
          JOIN "ReturnLog" rl ON rl.id = rli."returnLogId"
          WHERE rl."createdAt" >= ${returnsStart}
            AND rl.condition IN ('GOOD', 'DIFFERENT')
            AND rl."warehouseId" = ${warehouseId}
          GROUP BY rli."productId"
        `
      : prisma.$queryRaw<{ productId: string; quantity: number }[]>`
          SELECT rli."productId", SUM(rli.quantity)::int AS quantity
          FROM "ReturnLogItem" rli
          JOIN "ReturnLog" rl ON rl.id = rli."returnLogId"
          WHERE rl."createdAt" >= ${returnsStart}
            AND rl.condition IN ('GOOD', 'DIFFERENT')
          GROUP BY rli."productId"
        `,
  ]);

  const stockByProduct = new Map<string, number>();
  for (const row of inventoryRows) {
    stockByProduct.set(row.productId, (stockByProduct.get(row.productId) ?? 0) + row.quantity);
  }

  const ropById = new Map(ropSnapshot.items.map((it) => [it.productId, it]));
  const products = ropSnapshot.items.map((item) => ({
    id: item.productId,
    sku: item.sku,
    name: item.name,
    hpp: ropSnapshot.hppMap[item.productId] ?? 0,
    smartAvg: item.smartAvg,
    isWinningOrFast: item.stage === "WINNING" || item.smartAvg >= 3,
    currentStatus: item.status,
    currentStock: stockByProduct.get(item.productId) ?? 0,
  }));

  const supplierNameById = new Map(suppliers.map((s) => [s.id, s.name]));
  const itemsByPoId = new Map<string, HealthPoItemRecord[]>();
  for (const row of poItemRows) {
    const prod = ropById.get(row.productId);
    const entry: HealthPoItemRecord = {
      productId: row.productId,
      sku: prod?.sku ?? row.productId,
      name: prod?.name ?? "Produk",
      quantity: row.quantity,
      receivedQty: row.receivedQty,
      unitCost: row.adjustedPrice ?? row.buyPrice,
    };
    const list = itemsByPoId.get(row.purchaseOrderId);
    if (list) list.push(entry);
    else itemsByPoId.set(row.purchaseOrderId, [entry]);
  }

  const pos: HealthPoRecord[] = poRows.map((po) => ({
    id: po.id,
    poNumber: po.poNumber,
    status: po.status,
    orderDate: po.orderDate,
    receivedDate: po.receivedDate,
    supplierId: po.supplierId,
    supplierName: po.supplierId ? supplierNameById.get(po.supplierId) ?? null : null,
    warehouseId: po.warehouseId,
    note: po.note,
    totalInvoice: po.totalInvoice,
    items: itemsByPoId.get(po.id) ?? [],
  }));

  const consumableIds = ropSnapshot.items
    .filter((it) => it.isConsumable)
    .map((it) => it.productId);
  const consumableIdSet = new Set(consumableIds);

  const [consumableOutGrouped, lastConsumableOutGrouped] = consumableIds.length > 0
    ? await Promise.all([
        prisma.stockMutation.groupBy({
          by: ["productId", "date"],
          where: {
            productId: { in: consumableIds },
            date: { gte: salesStart },
            outQty: { gt: 0 },
            ...(warehouseId ? { warehouseId } : {}),
          },
          _sum: { outQty: true },
        }),
        prisma.stockMutation.groupBy({
          by: ["productId"],
          where: {
            productId: { in: consumableIds },
            outQty: { gt: 0 },
            ...(warehouseId ? { warehouseId } : {}),
          },
          _max: { date: true },
        }),
      ])
    : [[], []];

  const lastSaleDayByProduct = new Map<string, number>();
  for (const row of lastSalesGrouped) {
    if (row._max.date && !consumableIdSet.has(row.productId)) {
      lastSaleDayByProduct.set(row.productId, normalizeUtcDateToDayMs(row._max.date));
    }
  }
  for (const row of lastConsumableOutGrouped) {
    if (row._max.date) {
      lastSaleDayByProduct.set(row.productId, normalizeUtcDateToDayMs(row._max.date));
    }
  }

  const codUnitPriceByProduct = new Map<string, number>();

  const activeWarehouse = warehouseId ? warehouses.find((w) => w.id === warehouseId) ?? null : null;

  const mergedSalesRows = [
    ...salesGrouped
      .filter((s) => !consumableIdSet.has(s.productId))
      .map((s) => ({
        productId: s.productId,
        dayMs: normalizeUtcDateToDayMs(s.date),
        quantity: s._sum.quantity ?? 0,
      })),
    ...consumableOutGrouped.map((c) => ({
      productId: c.productId,
      dayMs: normalizeUtcDateToDayMs(c.date),
      quantity: c._sum.outQty ?? 0,
    })),
  ];

  return computeInventoryHealth({
    todayDayMs,
    rangeDays,
    warehouseId: activeWarehouse?.id ?? null,
    warehouseName: activeWarehouse?.name ?? null,
    warehouses,
    products,
    mutations: mutationRows.map((m) => ({
      productId: m.productId,
      dayMs: normalizeUtcDateToDayMs(m.date),
      inQty: m.inQty,
      outQty: m.outQty,
    })),
    salesRows: mergedSalesRows,
    lastSaleDayByProduct,
    returns30d: returnRows,
    codUnitPriceByProduct,
    pos,
  });
}
