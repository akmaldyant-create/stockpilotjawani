import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";

/**
 * GET /api/returns/lookup?resi=X
 * Cek dua source untuk preview retur:
 *  1. PendingReturn (dari Mengantar API category=rts) — paket terdeteksi RTS, belum di-scan
 *  2. OutboundOrder dengan status SCANNED — fallback untuk channel non-Mengantar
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

    // Reject double-scan early (universal): kalau sudah ada ReturnLog untuk resi ini, blok di lookup.
    const existingLog = await prisma.returnLog.findUnique({
      where: { resi },
      select: { id: true },
    });
    if (existingLog) {
      return NextResponse.json(
        { error: "Resi ini sudah pernah di-scan retur sebelumnya." },
        { status: 409 }
      );
    }

    const pending = await prisma.pendingReturn.findUnique({
      where: { resi },
      include: {
        items: { include: { product: { select: { id: true, sku: true, name: true } } } },
        warehouse: { select: { id: true, name: true } },
      },
    });

    if (pending && !pending.receivedAt) {
      if (!canAccessWarehouse(access, pending.warehouseId)) {
        return NextResponse.json({ error: "Resi tidak ditemukan" }, { status: 404 });
      }
      return NextResponse.json({
        source: "pending_return",
        resi: pending.resi,
        channel: pending.channel,
        warehouseId: pending.warehouseId,
        warehouse: pending.warehouse.name,
        items: pending.items.map((i) => ({
          productId: i.productId,
          sku: i.product.sku,
          name: i.product.name,
          quantity: i.quantity,
        })),
      });
    }

    if (pending?.receivedAt) {
      return NextResponse.json(
        { error: "Resi ini sudah pernah di-scan retur sebelumnya." },
        { status: 409 }
      );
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
    if (!order.warehouseId || !order.warehouse || !canAccessWarehouse(access, order.warehouseId)) {
      return NextResponse.json({ error: "Resi tidak ditemukan" }, { status: 404 });
    }

    return NextResponse.json({
      source: "outbound",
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
