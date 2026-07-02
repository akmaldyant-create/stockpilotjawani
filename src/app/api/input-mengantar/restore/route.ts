import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 15;

// Kembalikan order dari "excluded" ke "ready" (batal hapus). Kodepos gak perlu
// divalidasi ulang — order ini sebelumnya sudah valid sebelum di-exclude.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket !== "excluded") return NextResponse.json({ error: "Order bukan di keranjang Dihapus" }, { status: 400 });

    await prisma.inputMengantarOrder.update({ where: { scalevOrderId }, data: { bucket: "ready" } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("restore error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
