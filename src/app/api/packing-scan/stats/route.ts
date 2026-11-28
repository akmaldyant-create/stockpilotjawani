import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { canScanPacking, isWarehouseScopedRole } from "@/lib/roles";
import { packingListWarehouseWhere, SCAN_TIME_WAREHOUSE_LABEL } from "@/lib/packing-scan-warehouse";

export async function GET() {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const warehouseScoped = isWarehouseScopedRole(access.role);
    const pendingWhere = packingListWarehouseWhere({
      role: access.role,
      staffWarehouseId: warehouseScoped ? access.warehouseId : null,
      requestedWarehouseId: null,
      status: "PENDING",
    });
    const scannedWhere = packingListWarehouseWhere({
      role: access.role,
      staffWarehouseId: warehouseScoped ? access.warehouseId : null,
      requestedWarehouseId: null,
      status: "SCANNED",
    });

    const [pending, scannedToday, byWarehouse] = await Promise.all([
      prisma.outboundOrder.count({ where: { status: "PENDING", ...pendingWhere } }),
      prisma.outboundOrder.count({
        where: { status: "SCANNED", scannedAt: { gte: today }, ...scannedWhere },
      }),
      prisma.outboundOrder.groupBy({
        by: ["warehouseId", "status"],
        _count: true,
        where: {
          status: { in: ["PENDING", "SCANNED"] },
          ...(pendingWhere && scannedWhere
            ? { OR: [pendingWhere, scannedWhere] }
            : {}),
        },
      }),
    ]);

    const warehouseIds = [...new Set(byWarehouse.map((g) => g.warehouseId).filter((id): id is string => Boolean(id)))];
    const warehouses = warehouseIds.length === 0
      ? []
      : await prisma.warehouse.findMany({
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
    const unassignedPending = byWarehouse
      .filter((g) => g.warehouseId == null && g.status === "PENDING")
      .reduce((sum, g) => sum + g._count, 0);
    if (unassignedPending > 0) {
      warehouseStats.push({
        warehouseId: "unassigned",
        name: SCAN_TIME_WAREHOUSE_LABEL,
        pending: unassignedPending,
        scanned: 0,
      });
    }

    return NextResponse.json({ pending, scannedToday, warehouseStats });
  } catch (error) {
    console.error("Packing stats error:", error);
    return NextResponse.json({ error: "Gagal memuat statistik" }, { status: 500 });
  }
}
