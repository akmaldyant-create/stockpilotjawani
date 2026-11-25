import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, scopedWarehouseId } from "@/lib/access";

/**
 * GET /api/returns/stats — Ringkasan retur untuk halaman Scan Retur:
 *  - pendingRts: jumlah PendingReturn yang belum discan (receivedAt = null)
 *  - returnedToday: jumlah ReturnLog yang dicatat hari ini
 */
export async function GET() {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const scopeWh = scopedWarehouseId(access, null);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const whFilter = scopeWh ? { warehouseId: scopeWh } : {};

    const [pendingRts, returnedToday] = await Promise.all([
      prisma.pendingReturn.count({
        where: { receivedAt: null, ...whFilter },
      }),
      prisma.returnLog.count({
        where: { createdAt: { gte: today }, ...whFilter },
      }),
    ]);

    return NextResponse.json({ pendingRts, returnedToday });
  } catch (error) {
    console.error("Return stats error:", error);
    return NextResponse.json({ error: "Gagal memuat statistik retur" }, { status: 500 });
  }
}
