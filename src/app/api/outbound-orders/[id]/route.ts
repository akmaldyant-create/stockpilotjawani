import { NextRequest, NextResponse } from "next/server";
import { canAdjustWarehouse, getAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const order = await prisma.outboundOrder.findUnique({
      where: { id },
      select: { id: true, status: true, resi: true, warehouseId: true },
    });
    if (!order) {
      return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    }
    const allowed =
      access.role === "OWNER" ||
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
