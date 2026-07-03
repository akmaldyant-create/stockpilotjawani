import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 15;

// Perbaiki gudang order di keranjang "needs_review" yang sebabnya gudang_mismatch
// (stok ada di gudang lain) atau origin_unrecognized (nama gudang Scalev tak dikenal).
// `warehouseName` opsional: kalau kosong, pakai saran sistem (order.suggestedWarehouse).
// Aman menulis nama pendek (mis. "Depok") ke `origin` — pickPickupByName tetap
// mencocokkan ke "HAVANA STORE (DEPOK)" lewat pencocokan substring.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    const warehouseNameInput = body.warehouseName ? String(body.warehouseName) : null;
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket !== "needs_review" || !["gudang_mismatch", "origin_unrecognized"].includes(order.needsReviewReason ?? "")) {
      return NextResponse.json({ error: "Order ini bukan kasus gudang salah/tidak dikenali" }, { status: 400 });
    }

    const target = warehouseNameInput ?? order.suggestedWarehouse;
    if (!target) return NextResponse.json({ error: "Pilih gudang tujuan dulu" }, { status: 400 });

    const warehouse = await prisma.warehouse.findUnique({ where: { name: target } });
    if (!warehouse || !warehouse.isActive) {
      return NextResponse.json({ error: `Gudang "${target}" tidak dikenali/aktif` }, { status: 400 });
    }

    await prisma.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: { origin: warehouse.name, bucket: "ready", suggestedWarehouse: null, needsReviewReason: null, validationNote: null },
    });
    return NextResponse.json({ ok: true, bucket: "ready", origin: warehouse.name });
  } catch (e) {
    console.error("fix-gudang error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
