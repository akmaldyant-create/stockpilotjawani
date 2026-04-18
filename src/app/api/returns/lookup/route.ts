import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/returns/lookup?resi=X
 * Auto-lookup OutboundOrder yang sudah SCANNED untuk preview retur.
 */
export async function GET(request: NextRequest) {
  try {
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

    if (!order) {
      return NextResponse.json({ error: "Resi tidak ditemukan" }, { status: 404 });
    }
    if (order.status !== "SCANNED") {
      return NextResponse.json(
        { error: `Resi ini belum di-pack (status: ${order.status}). Retur hanya untuk order yang sudah keluar.` },
        { status: 409 }
      );
    }

    return NextResponse.json({
      resi: order.resi,
      channel: order.channel,
      warehouseId: order.warehouseId,
      warehouse: order.warehouse.name,
      scannedAt: order.scannedAt,
      items: order.items.map((i) => ({
        productId: i.productId,
        sku: i.product.sku,
        name: i.product.name,
        quantity: i.quantity,
      })),
    });
  } catch (error) {
    console.error("Return lookup error:", error);
    return NextResponse.json({ error: "Lookup gagal" }, { status: 500 });
  }
}
