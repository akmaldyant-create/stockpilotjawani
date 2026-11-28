import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { reprioritizeInputMengantar } from "@/lib/mengantar-prioritize";
import { canonicalMengantarOrigin } from "@/lib/stock-mutation";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 15;

// Perbaiki gudang order di keranjang "stok_kurang" yang sebabnya gudang_mismatch
// (stok ada di gudang lain) atau origin_unrecognized (nama gudang Scalev tak dikenal).
// `warehouseName` opsional: kalau kosong, pakai saran sistem (order.suggestedWarehouse).
// `origin` selalu disimpan sebagai nama pickup lengkap (mis. "HAVANA STORE (DEPOK)")
// supaya filter dan batch tidak terpecah antara nama internal dan nama dari Scalev.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    const warehouseNameInput = body.warehouseName ? String(body.warehouseName) : null;
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket !== "stok_kurang" || !["gudang_mismatch", "origin_unrecognized"].includes(order.needsReviewReason ?? "")) {
      return NextResponse.json({ error: "Order ini bukan kasus gudang salah/tidak dikenali" }, { status: 400 });
    }

    const target = warehouseNameInput ?? order.suggestedWarehouse;
    if (!target) return NextResponse.json({ error: "Pilih gudang tujuan dulu" }, { status: 400 });

    const warehouse = await prisma.warehouse.findUnique({ where: { name: target } });
    if (!warehouse || !warehouse.isActive) {
      return NextResponse.json({ error: `Gudang "${target}" tidak dikenali/aktif` }, { status: 400 });
    }

    const canonicalOrigin = canonicalMengantarOrigin(warehouse.name);
    await prisma.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: { origin: canonicalOrigin },
    });
    await reprioritizeInputMengantar(prisma);
    const updated = await prisma.inputMengantarOrder.findUniqueOrThrow({ where: { scalevOrderId } });
    return NextResponse.json({ ok: true, bucket: updated.bucket, origin: canonicalOrigin });
  } catch (e) {
    console.error("fix-gudang error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
