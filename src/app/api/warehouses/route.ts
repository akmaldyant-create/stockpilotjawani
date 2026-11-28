import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { isWarehouseScopedRole } from "@/lib/roles";

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // ?all=1 → kembalikan semua gudang aktif walau STAFF (dipakai form Transfer Stok untuk
    // memilih gudang TUJUAN yang bukan gudang si staff). Default tetap scoped ke gudang staff.
    const all = new URL(request.url).searchParams.get("all") === "1";

    const where: Record<string, unknown> = { isActive: true };
    if (!all && isWarehouseScopedRole(access.role)) {
      if (!access.warehouseId) return NextResponse.json([]);
      where.id = access.warehouseId;
    }

    const warehouses = await prisma.warehouse.findMany({
      where,
      orderBy: { name: "asc" },
    });
    return NextResponse.json(warehouses);
  } catch (error) {
    console.error("Warehouses API error:", error);
    return NextResponse.json([], { status: 503 });
  }
}
