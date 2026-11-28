import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

// Setujui notes pada gerbang "Perlu Dicek". Kodepos diverifikasi lagi sebagai pengaman,
// lalu SELURUH state machine dijalankan ulang; route ini tidak pernah menulis "ready" langsung.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket !== "needs_review") return NextResponse.json({ error: "Order bukan di gerbang Perlu Dicek" }, { status: 400 });
    if (!order.notes?.trim()) return NextResponse.json({ error: "Order tidak memiliki notes untuk disetujui" }, { status: 400 });

    const [res] = await validateKodeposBatch(prisma, [
      { province: order.province, city: order.city, kecamatan: order.kecamatan, postalCode: order.postalCode },
    ]);

    if (res.valid) {
      const assigneeIssue = getStoredAssigneeIssue(order);
      await prisma.inputMengantarOrder.update({
        where: { scalevOrderId },
        data: {
          reviewedNotes: order.notes,
          bucket: assigneeIssue ? "needs_review" : "ready",
          validationNote: assigneeIssue,
          needsReviewReason: assigneeIssue ? "assignee_unmapped" : null,
        },
      });
      const updated = await prisma.inputMengantarOrder.findUniqueOrThrow({ where: { scalevOrderId } });
      return NextResponse.json({ ok: true, bucket: updated.bucket, assigneeBlocked: Boolean(assigneeIssue) });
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
