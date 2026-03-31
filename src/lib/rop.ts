import { prisma } from "@/lib/prisma";

export interface RopResult {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  leadTimeDays: number;
  safetyStock: number;
  avgDailySales: number;
  rop: number;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  status: "REORDER" | "WARNING" | "OK" | "NO_DATA";
}

export async function calculateRop(): Promise<RopResult[]> {
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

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
    const totalSales = product.dailySales.reduce(
      (sum, s) => sum + s.quantity,
      0
    );
    const daysWithData = product.dailySales.length;
    const avgDailySales = daysWithData > 0 ? totalSales / 30 : 0;
    const rop = avgDailySales * product.leadTimeDays + product.safetyStock;
    const totalStock = product.inventory.reduce(
      (sum, inv) => sum + inv.quantity,
      0
    );

    let status: RopResult["status"] = "OK";
    if (daysWithData === 0) {
      status = "NO_DATA";
    } else if (totalStock <= rop) {
      status = "REORDER";
    } else if (totalStock <= rop * 1.2) {
      status = "WARNING";
    }

    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      leadTimeDays: product.leadTimeDays,
      safetyStock: product.safetyStock,
      avgDailySales,
      rop,
      totalStock,
      stockByWarehouse: product.inventory.map((inv) => ({
        warehouseName: inv.warehouse.name,
        quantity: inv.quantity,
      })),
      status,
    };
  });
}
