import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ scalevHandlerId: string }> },
) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const { scalevHandlerId: rawHandlerId } = await params;
    const scalevHandlerId = decodeURIComponent(rawHandlerId).trim();
    if (!scalevHandlerId) return NextResponse.json({ error: "ID handler Scalev wajib" }, { status: 400 });

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe<Array<{ locked: string }>>(
        "SELECT pg_advisory_xact_lock(hashtext('input_mengantar_cycle'))::text AS locked",
      );
      const deleted = await tx.inputMengantarHandlerMapping.deleteMany({ where: { scalevHandlerId } });
      const activeRun = await tx.inputMengantarRun.findFirst({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } });
      if (!activeRun) return { deleted: deleted.count, activeOrdersUpdated: 0, ordersDemoted: 0 };

      const otherRows = await tx.inputMengantarOrder.updateMany({
        where: { runId: activeRun.id, scalevHandlerId, bucket: { notIn: ["ready", "sent", "send_uncertain"] } },
        data: { mengantarAssigneeId: null },
      });
      const demoted = await tx.inputMengantarOrder.updateMany({
        where: { runId: activeRun.id, scalevHandlerId, bucket: "ready" },
        data: {
          mengantarAssigneeId: null,
          bucket: "needs_review",
          needsReviewReason: "assignee_unmapped",
          validationNote: "Mapping handler dihapus. Pilih kembali user Mengantar sebelum order dikirim.",
        },
      });
      return {
        deleted: deleted.count,
        activeOrdersUpdated: demoted.count + otherRows.count,
        ordersDemoted: demoted.count,
      };
    }, { timeout: 30_000, maxWait: 5_000 });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("Handler mapping DELETE error:", error);
    return NextResponse.json(
      { error: "Gagal menghapus mapping handler: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}
