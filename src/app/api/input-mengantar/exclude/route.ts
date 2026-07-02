import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 15;

// Keluarkan order dari "ready" (gak akan diinput ke Mengantar). Bucket "excluded" dilindungi
// dari re-pull sama seperti "sent" (lihat pull/route.ts) — jadi gak muncul lagi walau
// order-nya masih in_process di Scalev. Reversible lewat /restore.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket === "sent") return NextResponse.json({ error: "Order sudah terkirim" }, { status: 400 });

    await prisma.inputMengantarOrder.update({ where: { scalevOrderId }, data: { bucket: "excluded" } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("exclude error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
