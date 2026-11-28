import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { scopedWarehouseId } from "@/lib/access";
import { canScanPacking } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

/**
 * GET /api/returns/stats — Ringkasan retur untuk halaman Scan Retur:
 *  - pendingRts: jumlah PendingReturn yang belum discan (receivedAt = null)
 *  - returnedToday: jumlah ReturnLog yang dicatat hari ini
 */
export async function GET() {
  try {
    const auth = await requireRole(canScanPacking);
    if (auth.response) return auth.response;

    const scopeWh = scopedWarehouseId(auth.access, null);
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
