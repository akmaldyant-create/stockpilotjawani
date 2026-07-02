import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";

export const maxDuration = 30;

// Pindahkan order dari "needs_review" (sudah dicek notes-nya oleh user) ke "ready".
// Order needs_review BELUM divalidasi kodepos saat pull (disisihkan karena ada notes),
// jadi divalidasi di sini: valid → ready; tidak valid → bad_kodepos (biar diperbaiki).
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket === "sent") return NextResponse.json({ error: "Order sudah terkirim" }, { status: 400 });

    const [res] = await validateKodeposBatch(prisma, [
      { province: order.province, city: order.city, kecamatan: order.kecamatan, postalCode: order.postalCode },
    ]);

    if (res.valid) {
      await prisma.inputMengantarOrder.update({
        where: { scalevOrderId },
        data: { bucket: "ready", suggestedKodepos: null, validationNote: null },
      });
      return NextResponse.json({ ok: true, bucket: "ready" });
    }

    // Kodepos bermasalah → alihkan ke bad_kodepos supaya user perbaiki kodepos dulu.
    await prisma.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: { bucket: "bad_kodepos", suggestedKodepos: res.suggestion, validationNote: res.note },
    });
    return NextResponse.json({ ok: true, bucket: "bad_kodepos", note: res.note, suggestion: res.suggestion });
  } catch (e) {
    console.error("move error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
