import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { reprioritizeInputMengantar } from "@/lib/mengantar-prioritize";
import { getActiveInputMengantarRun } from "@/lib/input-mengantar-cycle";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 15;

// Kembalikan order yang dihapus ke awal state machine. Tidak boleh langsung "ready" karena
// stok, kodepos, atau notes bisa berubah selama order berada di bucket excluded.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket !== "excluded") return NextResponse.json({ error: "Order bukan di keranjang Dihapus" }, { status: 400 });
    const run = await getActiveInputMengantarRun(prisma);
    if (!run || order.runId !== run.id) {
      return NextResponse.json({ error: "Siklus order ini sudah ditutup. Order akan dinilai lagi pada tarikan berikutnya." }, { status: 409 });
    }

    await prisma.inputMengantarOrder.update({ where: { scalevOrderId }, data: { bucket: "stok_kurang" } });
    await reprioritizeInputMengantar(prisma);
    const updated = await prisma.inputMengantarOrder.findUniqueOrThrow({ where: { scalevOrderId } });
    return NextResponse.json({ ok: true, bucket: updated.bucket });
  } catch (e) {
    console.error("restore error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
