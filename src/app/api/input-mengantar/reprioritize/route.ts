import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { reprioritizeInputMengantar } from "@/lib/mengantar-prioritize";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 60;

// Isi slot kosong memakai antrean Masalah Stok tanpa mengacak pemenang run yang sudah
// dialokasikan. Kodepos/notes/ready tidak pernah diturunkan kembali ke gerbang stok.
export async function POST() {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const result = await reprioritizeInputMengantar(prisma);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("Reprioritize error:", error);
    return NextResponse.json(
      { error: "Gagal memprioritaskan ulang: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}
