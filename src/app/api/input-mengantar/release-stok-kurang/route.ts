import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 15;

// Kembalikan order dari "stok_kurang" ke "ready" (Akmal sudah putuskan: order ini
// yang diproses duluan dari beberapa yang bersaing, atau stoknya sudah ditambah).
// TIDAK divalidasi ulang di sini — kalau ternyata stok masih kurang, gerbang cek stok
// di send/route.ts otomatis menangkapnya lagi pas dicoba kirim (aman, sama seperti
// pola restore/route.ts untuk excluded→ready).
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket !== "stok_kurang") {
      return NextResponse.json({ error: "Order bukan di keranjang Stok Kurang" }, { status: 400 });
    }

    await prisma.inputMengantarOrder.update({ where: { scalevOrderId }, data: { bucket: "ready", validationNote: null } });
    return NextResponse.json({ ok: true, bucket: "ready" });
  } catch (e) {
    console.error("release-stok-kurang error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
