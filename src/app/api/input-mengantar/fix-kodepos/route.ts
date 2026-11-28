import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";
import { hasPendingNotes } from "@/lib/mengantar-prioritize";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

// Perbaiki kodepos di gerbang "Kodepos Bermasalah". Kalau valid, simpan lalu jalankan
// seluruh state machine: order dengan notes akan masuk "needs_review", bukan melompat ke ready.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    const postalCode = String(body.postalCode ?? "").trim();

    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });
    if (!/^\d{5}$/.test(postalCode)) return NextResponse.json({ error: "Kodepos harus 5 digit" }, { status: 400 });

    const order = await prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (order.bucket !== "bad_kodepos") return NextResponse.json({ error: "Order bukan di gerbang Kodepos Bermasalah" }, { status: 400 });

    // Validasi ulang kodepos baru terhadap kecamatan/kota order.
    const [res] = await validateKodeposBatch(prisma, [
      { province: order.province, city: order.city, kecamatan: order.kecamatan, postalCode },
    ]);

    // Kodepos yang tidak sesuai tidak dapat dipaksa melewati gerbang ini.
    if (!res.valid) {
      return NextResponse.json({ ok: false, valid: false, validCodes: res.validCodes, note: res.note });
    }

    const pendingNotes = hasPendingNotes(order.notes, order.reviewedNotes);
    const assigneeIssue = getStoredAssigneeIssue(order);
    await prisma.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: {
        postalCode,
        bucket: pendingNotes || assigneeIssue ? "needs_review" : "ready",
        suggestedKodepos: null,
        validationNote: !pendingNotes ? assigneeIssue : null,
        needsReviewReason: !pendingNotes && assigneeIssue ? "assignee_unmapped" : null,
      },
    });
    const updated = await prisma.inputMengantarOrder.findUniqueOrThrow({ where: { scalevOrderId } });
    return NextResponse.json({ ok: true, valid: true, bucket: updated.bucket });
  } catch (e) {
    console.error("fix-kodepos error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
