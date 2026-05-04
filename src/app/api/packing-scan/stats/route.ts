import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";

export async function GET() {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const scopeWh = access.role === "WAREHOUSE_STAFF" ? access.warehouseId! : undefined;
    const baseWhere = scopeWh ? { warehouseId: scopeWh } : {};

    const [pending, scannedToday, byWarehouse] = await Promise.all([
      prisma.outboundOrder.count({ where: { ...baseWhere, status: "PENDING" } }),
      prisma.outboundOrder.count({
        where: { ...baseWhere, status: "SCANNED", scannedAt: { gte: today } },
      }),
      prisma.outboundOrder.groupBy({
        by: ["warehouseId", "status"],
        _count: true,
        where: { ...baseWhere, status: { in: ["PENDING", "SCANNED"] } },
      }),
    ]);

    // Get warehouse names
    const warehouseIds = [...new Set(byWarehouse.map((g) => g.warehouseId))];
    const warehouses = await prisma.warehouse.findMany({
      where: { id: { in: warehouseIds } },
      select: { id: true, name: true },
    });
    const whMap = new Map(warehouses.map((w) => [w.id, w.name]));

    const warehouseStats = warehouseIds.map((id) => ({
      warehouseId: id,
      name: whMap.get(id) ?? id,
      pending: byWarehouse.find((g) => g.warehouseId === id && g.status === "PENDING")?._count ?? 0,
      scanned: byWarehouse.find((g) => g.warehouseId === id && g.status === "SCANNED")?._count ?? 0,
    }));

    return NextResponse.json({ pending, scannedToday, warehouseStats });
  } catch (error) {
    console.error("Packing stats error:", error);
    return NextResponse.json({ error: "Gagal memuat statistik" }, { status: 500 });
  }
}
