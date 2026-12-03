import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fixGudangAndRefill, InputMengantarActionError } from "@/lib/input-mengantar-mutations";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 15;

// Perbaiki gudang order di keranjang "stok_kurang" yang sebabnya gudang_mismatch
// (stok ada di gudang lain) atau origin_unrecognized (nama gudang Scalev tak dikenal).
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    const warehouseNameInput = body.warehouseName ? String(body.warehouseName) : null;
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const result = await fixGudangAndRefill(prisma, scalevOrderId, warehouseNameInput);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof InputMengantarActionError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error("fix-gudang error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
