import { NextRequest, NextResponse } from "next/server";
import { canAdjustWarehouse, getAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { isOpsOrAbove, isSuperAdmin } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireRole(isOpsOrAbove);
    if (auth.response) return auth.response;
    const { access } = auth;
    const { id } = await params;
    const order = await prisma.outboundOrder.findUnique({
      where: { id },
      select: { id: true, status: true, resi: true, warehouseId: true },
    });
    if (!order) {
      return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    }
    const allowed =
      isSuperAdmin(access) ||
      (order.warehouseId !== null && canAdjustWarehouse(access, order.warehouseId));
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (order.status === "SCANNED") {
      return NextResponse.json(
        { error: "Resi sudah di-scan & stok sudah berkurang. Pakai flow retur untuk mengembalikan stok." },
        { status: 409 }
      );
    }
    await prisma.outboundOrder.delete({ where: { id } });
    return NextResponse.json({ ok: true, resi: order.resi });
  } catch (error) {
    console.error("Outbound order delete error:", error);
    return NextResponse.json({ error: "Gagal menghapus order" }, { status: 500 });
  }
}
