import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";

export const maxDuration = 30;

// Perbaiki kodepos order di keranjang "bad_kodepos". Validasi ulang kodepos baru
// terhadap kecamatan/kota order; kalau cocok → pindahkan ke "ready" (Siap Input).
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    const postalCode = String(body.postalCode ?? "").trim();
    const force = body.force === true;

    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });
    if (!/^\d{5}$/.test(postalCode)) return NextResponse.json({ error: "Kodepos harus 5 digit" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });

    // Validasi ulang kodepos baru terhadap kecamatan/kota order.
    const [res] = await validateKodeposBatch(prisma, [
      { province: order.province, city: order.city, kecamatan: order.kecamatan, postalCode },
    ]);

    // Kalau tidak cocok & tidak dipaksa → jangan pindahkan; balikkan opsi valid.
    if (!res.valid && !force) {
      return NextResponse.json({ ok: false, valid: false, validCodes: res.validCodes, note: res.note });
    }

    await prisma.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: {
        postalCode,
        bucket: "ready",
        suggestedKodepos: null,
        validationNote: res.valid ? null : "kodepos diubah manual (paksa)",
      },
    });
    return NextResponse.json({ ok: true, valid: res.valid, bucket: "ready" });
  } catch (e) {
    console.error("fix-kodepos error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
