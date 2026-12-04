import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { excludeAndRefillInputMengantar } from "@/lib/input-mengantar-cycle";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 15;

// Keluarkan order dari siklus aktif, lepaskan alokasinya, lalu isi slot dengan prioritas
// berikutnya. Status excluded hanya berlaku pada run ini; tarikan baru boleh menilainya lagi.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const result = await excludeAndRefillInputMengantar(prisma, scalevOrderId);
    invalidateRopCache();
    return NextResponse.json({ ok: true, promoted: result.promoted });
  } catch (e) {
    console.error("exclude error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
