import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";
import { getActiveInputMengantarRun } from "@/lib/input-mengantar-cycle";
import { resolvePostStockGate } from "@/lib/input-mengantar-gates";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const ids: string[] = Array.isArray(body.scalevOrderIds)
      ? [...new Set<string>(body.scalevOrderIds.map(String).filter(Boolean))]
      : [];
    if (ids.length === 0) return NextResponse.json({ error: "Pilih minimal satu order" }, { status: 400 });

    const run = await getActiveInputMengantarRun(prisma);
    if (!run) return NextResponse.json({ error: "Tidak ada siklus aktif" }, { status: 409 });
    const rows = await prisma.inputMengantarOrder.findMany({
      where: { runId: run.id, bucket: "needs_review", scalevOrderId: { in: ids } },
    });
    const noteRows = rows.filter((row) => Boolean(row.notes?.trim()));
    const validation = await validateKodeposBatch(
      prisma,
      noteRows.map((row) => ({ province: row.province, city: row.city, kecamatan: row.kecamatan, postalCode: row.postalCode })),
    );

    const moved: { scalevOrderId: string; orderId: string }[] = [];
    const diverted: { scalevOrderId: string; orderId: string }[] = [];
    const blockedAssignee: { scalevOrderId: string; orderId: string }[] = [];
    await prisma.$transaction(
      noteRows.map((row, index) => {
        const result = validation[index];
        const assigneeIssue = getStoredAssigneeIssue(row);
        const gate = resolvePostStockGate({
          kodeposValid: result.valid,
          kodeposSuggestion: result.suggestion,
          kodeposNote: result.note,
          pendingNotes: false,
          assigneeIssue,
        });
        if (!result.valid) diverted.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId });
        else if (assigneeIssue) blockedAssignee.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId });
        else moved.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId });
        return prisma.inputMengantarOrder.update({
          where: { scalevOrderId: row.scalevOrderId },
          data: {
            ...(result.valid ? { reviewedNotes: row.notes } : {}),
            bucket: gate.bucket,
            suggestedKodepos: gate.suggestedKodepos,
            validationNote: gate.validationNote,
            needsReviewReason: gate.needsReviewReason,
          },
        });
      }),
    );

    return NextResponse.json({
      ok: true,
      moved,
      diverted,
      blockedAssignee,
      skippedWithoutNotes: rows.length - noteRows.length,
      requested: ids.length,
      found: rows.length,
    });
  } catch (error) {
    console.error("bulk move error:", error);
    return NextResponse.json({ error: "Gagal: " + (error instanceof Error ? error.message : "Unknown") }, { status: 500 });
  }
}
