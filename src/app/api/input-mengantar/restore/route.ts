import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { InputMengantarActionError, restoreAndRefill } from "@/lib/input-mengantar-mutations";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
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

    const result = await restoreAndRefill(prisma, scalevOrderId);
    invalidateRopCache();
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof InputMengantarActionError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error("restore error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
