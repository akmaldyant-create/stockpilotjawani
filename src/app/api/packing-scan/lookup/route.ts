import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";

/**
 * GET /api/packing-scan/lookup?resi=X
 * Preview an order before committing. No side effects.
 */
export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const resi = (searchParams.get("resi") ?? "").replace(/^'/, "").trim();
    if (!resi) {
      return NextResponse.json({ error: "Resi kosong" }, { status: 400 });
    }

    const order = await prisma.outboundOrder.findUnique({
      where: { resi },
      include: {
        items: { include: { product: { select: { id: true, sku: true, name: true } } } },
        warehouse: { select: { id: true, name: true } },
      },
    });

    if (!order || !canAccessWarehouse(access, order.warehouseId)) {
      return NextResponse.json({ error: "Resi tidak ditemukan dalam sistem" }, { status: 404 });
    }
    if (order.status === "SCANNED") {
      return NextResponse.json({ error: "Resi sudah di-scan sebelumnya", scannedAt: order.scannedAt }, { status: 409 });
    }
    if (order.status === "CANCELLED") {
      return NextResponse.json({ error: "Order sudah dibatalkan" }, { status: 410 });
    }

    return NextResponse.json({
      id: order.id,
      resi: order.resi,
      channel: order.channel,
      warehouseId: order.warehouseId,
      warehouse: order.warehouse.name,
      items: order.items.map((i) => ({
        id: i.id,
        productId: i.productId,
        sku: i.product.sku,
        name: i.product.name,
        quantity: i.quantity,
      })),
    });
  } catch (error) {
    console.error("Packing lookup error:", error);
    return NextResponse.json({ error: "Lookup gagal" }, { status: 500 });
  }
}
