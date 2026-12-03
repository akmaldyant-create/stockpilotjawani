import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateKodeposBatch } from "@/lib/kodepos";
import { hasPendingNotes } from "@/lib/mengantar-prioritize";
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
    const edits: { scalevOrderId: string; postalCode: string }[] = Array.isArray(body.edits)
      ? body.edits
          .map((item: unknown) => {
            const row = item as { scalevOrderId?: unknown; postalCode?: unknown };
            return { scalevOrderId: String(row.scalevOrderId ?? ""), postalCode: String(row.postalCode ?? "").trim() };
          })
          .filter((item: { scalevOrderId: string; postalCode: string }) => item.scalevOrderId && /^\d{5}$/.test(item.postalCode))
      : [];
    if (edits.length === 0) return NextResponse.json({ error: "Pilih minimal satu order dengan kodepos 5 digit" }, { status: 400 });

    const run = await getActiveInputMengantarRun(prisma);
    if (!run) return NextResponse.json({ error: "Tidak ada siklus aktif" }, { status: 409 });
    const codeById = new Map<string, string>(edits.map((item) => [item.scalevOrderId, item.postalCode]));
    const rows = await prisma.inputMengantarOrder.findMany({
      where: { runId: run.id, bucket: "bad_kodepos", scalevOrderId: { in: [...codeById.keys()] } },
    });
    const validation = await validateKodeposBatch(
      prisma,
      rows.map((row) => ({ province: row.province, city: row.city, kecamatan: row.kecamatan, postalCode: codeById.get(row.scalevOrderId) })),
    );

    const moved: { scalevOrderId: string; orderId: string; bucket: string }[] = [];
    const invalid: { scalevOrderId: string; orderId: string; validCodes: string[] }[] = [];
    await prisma.$transaction(
      rows.map((row, index) => {
        const result = validation[index];
        if (!result.valid) {
          invalid.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, validCodes: result.validCodes });
          return prisma.inputMengantarOrder.update({
            where: { scalevOrderId: row.scalevOrderId },
            data: { suggestedKodepos: result.suggestion, validationNote: result.note },
          });
        }
        const gate = resolvePostStockGate({
          kodeposValid: true,
          pendingNotes: hasPendingNotes(row.notes, row.reviewedNotes),
          assigneeIssue: getStoredAssigneeIssue(row),
        });
        moved.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, bucket: gate.bucket });
        return prisma.inputMengantarOrder.update({
          where: { scalevOrderId: row.scalevOrderId },
          data: {
            postalCode: codeById.get(row.scalevOrderId),
            bucket: gate.bucket,
            suggestedKodepos: gate.suggestedKodepos,
            validationNote: gate.validationNote,
            needsReviewReason: gate.needsReviewReason,
          },
        });
      }),
    );

    return NextResponse.json({ ok: true, moved, invalid, requested: edits.length, found: rows.length });
  } catch (error) {
    console.error("bulk fix-kodepos error:", error);
    return NextResponse.json({ error: "Gagal: " + (error instanceof Error ? error.message : "Unknown") }, { status: 500 });
  }
}
