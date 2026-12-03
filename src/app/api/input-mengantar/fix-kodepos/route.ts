import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";
import { hasPendingNotes } from "@/lib/mengantar-prioritize";
import { getActiveInputMengantarRun } from "@/lib/input-mengantar-cycle";
import { resolvePostStockGate } from "@/lib/input-mengantar-gates";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

// Perbaiki kodepos di gerbang "Kodepos Bermasalah". Kalau valid, simpan lalu jalankan
// gerbang pasca-stok: order dengan notes atau mapping CS akan masuk "needs_review".
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "");
    const postalCode = String(body.postalCode ?? "").trim();

    if (!scalevOrderId) return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });
    if (!/^\d{5}$/.test(postalCode)) return NextResponse.json({ error: "Kodepos harus 5 digit" }, { status: 400 });

    const [run, order] = await Promise.all([
      getActiveInputMengantarRun(prisma),
      prisma.inputMengantarOrder.findUnique({ where: { scalevOrderId } }),
    ]);
    if (!order) return NextResponse.json({ error: "Order tidak ditemukan" }, { status: 404 });
    if (!run || order.runId !== run.id) {
      return NextResponse.json({ error: "Siklus order ini sudah ditutup. Tarik order ulang terlebih dahulu." }, { status: 409 });
    }
    if (order.bucket !== "bad_kodepos") return NextResponse.json({ error: "Order bukan di gerbang Kodepos Bermasalah" }, { status: 400 });

    const [res] = await validateKodeposBatch(prisma, [
      { province: order.province, city: order.city, kecamatan: order.kecamatan, postalCode },
    ]);

    if (!res.valid) {
      return NextResponse.json({ ok: false, valid: false, validCodes: res.validCodes, note: res.note });
    }

    const pendingNotes = hasPendingNotes(order.notes, order.reviewedNotes);
    const assigneeIssue = getStoredAssigneeIssue(order);
    const gate = resolvePostStockGate({
      kodeposValid: true,
      pendingNotes,
      assigneeIssue,
    });
    const updated = await prisma.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: {
        postalCode,
        bucket: gate.bucket,
        suggestedKodepos: gate.suggestedKodepos,
        validationNote: gate.validationNote,
        needsReviewReason: gate.needsReviewReason,
      },
    });
    return NextResponse.json({ ok: true, valid: true, bucket: updated.bucket });
  } catch (e) {
    console.error("fix-kodepos error:", e);
    return NextResponse.json({ error: "Gagal: " + (e instanceof Error ? e.message : "Unknown") }, { status: 500 });
  }
}
