import { prisma } from "@/lib/prisma";

const Z_SCORE = 1.65; // 95% service level

export interface RopResult {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  leadTimeDays: number;
  safetyStock: number;
  smartAvg: number;
  avg7d: number;
  avg14d: number;
  avg30d: number;
  stdDevSales: number;
  rop: number;
  orderQty: number;
  targetDays: number;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  status: "OUT_OF_STOCK" | "REORDER" | "WARNING" | "OK" | "NO_DATA";
  momentum: "rising" | "falling" | "stable";
}

/**
 * Weighted Moving Average (WMA) for Paid Ads Business
 *
 * Sales dibagi 3 periode dengan bobot berbeda:
 *   - 1-7 hari terakhir  → bobot 3 (paling relevan, reflect campaign aktif)
 *   - 8-14 hari terakhir → bobot 2
 *   - 15-30 hari terakhir → bobot 1 (paling lama, least relevant)
 *
 * Smart Avg = Σ(daily_qty × weight) / Σ(weight per day)
 *
 * ROP = (Smart Avg × Lead Time) + Z × σ × √Lead Time
 * Order Qty = (Smart Avg × Lead Time × 2) + Safety Stock - Total Stok
 */
export async function calculateRop(): Promise<RopResult[]> {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const thirtyDaysAgo = new Date(today);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const fourteenDaysAgo = new Date(today);
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const products = await prisma.product.findMany({
    where: { isActive: true },
    include: {
      inventory: { include: { warehouse: true } },
      dailySales: {
        where: { date: { gte: thirtyDaysAgo } },
      },
    },
    orderBy: { name: "asc" },
  });

  return products.map((product) => {
    const salesData = product.dailySales;
    const daysWithData = salesData.length;

    // Split into periods
    const sales7d = salesData.filter((s) => new Date(s.date) >= sevenDaysAgo);
    const sales14d = salesData.filter((s) => new Date(s.date) >= fourteenDaysAgo);

    const total7d = sales7d.reduce((sum, s) => sum + s.quantity, 0);
    const total14d = sales14d.reduce((sum, s) => sum + s.quantity, 0);
    const total30d = salesData.reduce((sum, s) => sum + s.quantity, 0);

    const avg7d = sales7d.length > 0 ? total7d / 7 : 0;
    const avg14d = sales14d.length > 0 ? total14d / 14 : 0;
    const avg30d = daysWithData > 0 ? total30d / 30 : 0;

    // Weighted Moving Average
    // Weight each sale by recency: 1-7d = ×3, 8-14d = ×2, 15-30d = ×1
    let weightedSum = 0;
    let totalWeight = 0;

    for (const sale of salesData) {
      const saleDate = new Date(sale.date);
      const daysAgo = Math.floor(
        (today.getTime() - saleDate.getTime()) / (1000 * 60 * 60 * 24)
      );

      let weight: number;
      if (daysAgo <= 7) {
        weight = 3;
      } else if (daysAgo <= 14) {
        weight = 2;
      } else {
        weight = 1;
      }

      weightedSum += sale.quantity * weight;
      totalWeight += weight;
    }

    // Smart Avg = weighted daily average
    // Normalize by weighted day count (7×3 + 7×2 + 16×1 = 51 max weight)
    const weightedDays = Math.min(sales7d.length, 7) * 3
      + Math.min(sales14d.length - sales7d.length, 7) * 2
      + Math.max(daysWithData - sales14d.length, 0) * 1;

    const smartAvg = weightedDays > 0 ? weightedSum / weightedDays : 0;

    // Momentum: compare 7d vs 30d average
    let momentum: RopResult["momentum"] = "stable";
    if (avg30d > 0) {
      const ratio = avg7d / avg30d;
      if (ratio > 1.2) momentum = "rising";
      else if (ratio < 0.8) momentum = "falling";
    } else if (avg7d > 0) {
      momentum = "rising";
    }

    // Standard deviation (captures ads on/off variability)
    let stdDevSales = 0;
    if (daysWithData >= 2) {
      const dailyQtys = salesData.map((s) => s.quantity);
      const mean = total30d / daysWithData;
      const variance =
        dailyQtys.reduce((sum, q) => sum + Math.pow(q - mean, 2), 0) /
        (daysWithData - 1);
      stdDevSales = Math.sqrt(variance);
    }

    const leadTime = product.leadTimeDays;
    const sqrtLeadTime = Math.sqrt(leadTime);

    // ROP = (Smart Avg × Lead Time) + Z × σ × √Lead Time
    const demandDuringLeadTime = smartAvg * leadTime;
    const safetyStock = Z_SCORE * stdDevSales * sqrtLeadTime;
    const rop = demandDuringLeadTime + safetyStock;

    const totalStock = product.inventory.reduce(
      (sum, inv) => sum + inv.quantity,
      0
    );

    // Target Days of Stock based on momentum
    const TARGET_DAYS: Record<string, number> = {
      rising: 10,
      stable: 7,
      falling: 5,
    };
    const targetDays = daysWithData === 0 ? 3 : (TARGET_DAYS[momentum] ?? 7);
    const cappedTargetDays = Math.min(targetDays, 14);

    // Order Qty = max(0, WMA × Target Days - Current Stock)
    const targetStock = smartAvg * cappedTargetDays;
    const orderQty =
      totalStock < rop ? Math.ceil(Math.max(0, targetStock - totalStock)) : 0;

    let status: RopResult["status"];
    if (totalStock === 0 && daysWithData > 0) {
      status = "OUT_OF_STOCK";
    } else if (totalStock === 0 && daysWithData === 0) {
      status = "NO_DATA";
    } else if (daysWithData > 0 && totalStock <= rop) {
      status = "REORDER";
    } else if (daysWithData > 0 && totalStock <= rop * 1.2) {
      status = "WARNING";
    } else if (daysWithData === 0) {
      status = "NO_DATA";
    } else {
      status = "OK";
    }

    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      leadTimeDays: leadTime,
      safetyStock: Math.round(safetyStock),
      smartAvg,
      avg7d,
      avg14d,
      avg30d,
      stdDevSales,
      rop,
      orderQty,
      targetDays: cappedTargetDays,
      totalStock,
      stockByWarehouse: product.inventory.map((inv) => ({
        warehouseName: inv.warehouse.name,
        quantity: inv.quantity,
      })),
      status,
      momentum,
    };
  });
}
