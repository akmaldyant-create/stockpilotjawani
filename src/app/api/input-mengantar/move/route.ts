import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";
import { getActiveInputMengantarRun } from "@/lib/input-mengantar-cycle";
import { resolvePostStockGate } from "@/lib/input-mengantar-gates";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

// Setujui notes pada gerbang "Perlu Dicek". Kodepos diverifikasi lagi sebagai pengaman,
// lalu gerbang pasca-stok dijalankan ulang; route ini tidak pernah menulis "ready" langsung.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });

    const [run, order] = await Promise.all([
      getActiveInputMengantarRun(prisma),
      prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } }),
    ]);
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (!run || order.runId !== run.id) {
      return NextResponse.json({ error: "Siklus order ini sudah ditutup. Tarik order ulang terlebih dahulu." }, { status: 409 });
    }
    if (order.bucket !== "needs_review") return NextResponse.json({ error: "Order bukan di gerbang Perlu Dicek" }, { status: 400 });
    if (!order.notes?.trim()) return NextResponse.json({ error: "Order tidak memiliki notes untuk disetujui" }, { status: 400 });

    const [res] = await validateKodeposBatch(prisma, [
      { province: order.province, city: order.city, kecamatan: order.kecamatan, postalCode: order.postalCode },
    ]);

    const assigneeIssue = getStoredAssigneeIssue(order);
    const gate = resolvePostStockGate({
      kodeposValid: res.valid,
      kodeposSuggestion: res.suggestion,
      kodeposNote: res.note,
      pendingNotes: false,
      assigneeIssue,
    });

    const updated = await prisma.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: {
        ...(res.valid ? { reviewedNotes: order.notes } : {}),
        bucket: gate.bucket,
        suggestedKodepos: gate.suggestedKodepos,
        validationNote: gate.validationNote,
        needsReviewReason: gate.needsReviewReason,
      },
    });
    if (!res.valid) {
      return NextResponse.json({ ok: true, bucket: updated.bucket, note: res.note, suggestion: res.suggestion });
    }
    return NextResponse.json({ ok: true, bucket: updated.bucket, assigneeBlocked: Boolean(assigneeIssue) });
  } catch (e) {
    console.error("move error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
