import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { listMengantarAssignees } from "@/lib/mengantar-create";
import { hasPendingNotes } from "@/lib/mengantar-prioritize";
import { normalizeHandlerName, suggestMengantarAssigneeId } from "@/lib/mengantar-assignee";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

type MappingInput = {
  scalevHandlerId: string;
  mengantarAssigneeId: string;
};

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

function isPrismaUniqueError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
}

// Daftar handler berasal dari staging order yang benar-benar pernah ditarik dari Scalev.
// Nama hanya dipakai untuk saran awal; mapping tersimpan dan resolusi order tetap memakai ID.
export async function GET() {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const [activeRun, latestHandlers, mappings, mengantarAssignees] = await Promise.all([
      prisma.inputMengantarRun.findFirst({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } }),
      prisma.inputMengantarOrder.findMany({
        where: { scalevHandlerId: { not: null } },
        distinct: ["scalevHandlerId"],
        orderBy: [{ scalevHandlerId: "asc" }, { pulledAt: "desc" }],
        select: { scalevHandlerId: true, scalevHandlerName: true, scalevHandlerEmail: true },
      }),
      prisma.inputMengantarHandlerMapping.findMany({ orderBy: { scalevHandlerName: "asc" } }),
      listMengantarAssignees(),
    ]);

    const activeCounts = activeRun
      ? await prisma.inputMengantarOrder.groupBy({
          by: ["scalevHandlerId"],
          where: {
            runId: activeRun.id,
            scalevHandlerId: { not: null },
            bucket: { in: ["ready", "needs_review", "bad_kodepos", "stok_kurang"] },
          },
          _count: { _all: true },
        })
      : [];
    const activeCountByHandlerId = new Map(
      activeCounts.flatMap((row) => row.scalevHandlerId ? [[row.scalevHandlerId, row._count._all] as const] : []),
    );
    const mappingByHandlerId = new Map(mappings.map((mapping) => [mapping.scalevHandlerId, mapping]));

    const handlerById = new Map<string, {
      scalevHandlerId: string;
      scalevHandlerName: string;
      scalevHandlerEmail: string | null;
      activeOrderCount: number;
    }>();
    for (const handler of latestHandlers) {
      const id = clean(handler.scalevHandlerId);
      if (!id) continue;
      handlerById.set(id, {
        scalevHandlerId: id,
        scalevHandlerName: clean(handler.scalevHandlerName) || `Handler ${id}`,
        scalevHandlerEmail: clean(handler.scalevHandlerEmail) || null,
        activeOrderCount: activeCountByHandlerId.get(id) ?? 0,
      });
    }
    for (const mapping of mappings) {
      if (handlerById.has(mapping.scalevHandlerId)) continue;
      handlerById.set(mapping.scalevHandlerId, {
        scalevHandlerId: mapping.scalevHandlerId,
        scalevHandlerName: mapping.scalevHandlerName,
        scalevHandlerEmail: mapping.scalevHandlerEmail,
        activeOrderCount: 0,
      });
    }

    const handlers = [...handlerById.values()].sort((a, b) =>
      a.scalevHandlerName.localeCompare(b.scalevHandlerName, "id-ID"),
    );
    const normalizedNameCounts = new Map<string, number>();
    for (const handler of handlers) {
      const key = normalizeHandlerName(handler.scalevHandlerName);
      if (key) normalizedNameCounts.set(key, (normalizedNameCounts.get(key) ?? 0) + 1);
    }
    const unavailableAssigneeIds = new Set(mappings.map((mapping) => mapping.mengantarAssigneeId));
    const rows = handlers.map((handler) => {
      const mapping = mappingByHandlerId.get(handler.scalevHandlerId) ?? null;
      const normalizedName = normalizeHandlerName(handler.scalevHandlerName);
      const suggestedMengantarAssigneeId = !mapping && normalizedNameCounts.get(normalizedName) === 1
        ? suggestMengantarAssigneeId(handler.scalevHandlerName, mengantarAssignees, unavailableAssigneeIds)
        : null;
      if (suggestedMengantarAssigneeId) unavailableAssigneeIds.add(suggestedMengantarAssigneeId);
      return {
        ...handler,
        mapping: mapping
          ? {
              mengantarAssigneeId: mapping.mengantarAssigneeId,
              mengantarAssigneeName: mapping.mengantarAssigneeName,
              mengantarAssigneeEmail: mapping.mengantarAssigneeEmail,
              updatedAt: mapping.updatedAt,
            }
          : null,
        suggestedMengantarAssigneeId,
      };
    });

    return NextResponse.json({
      handlers: rows,
      assignees: mengantarAssignees.map((assignee) => ({
        id: assignee._id,
        name: clean(assignee.name) || "User tanpa nama",
        email: clean(assignee.email) || null,
      })),
      summary: {
        total: rows.length,
        mapped: rows.filter((row) => row.mapping).length,
        unmapped: rows.filter((row) => !row.mapping).length,
        activeOrders: rows.reduce((total, row) => total + row.activeOrderCount, 0),
      },
    });
  } catch (error) {
    console.error("Handler mapping GET error:", error);
    return NextResponse.json(
      { error: "Gagal memuat mapping handler: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

// Simpan satu atau beberapa mapping. Target Mengantar diverifikasi live sebelum ditulis.
// Order yang memang tertahan HANYA di gerbang mapping dapat dipromosikan karena status
// assignee_unmapped + alokasi aktif membuktikan stok, kodepos, dan notes sudah lolos.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const rawMappings = Array.isArray(body.mappings) ? body.mappings : [body];
    const entries: MappingInput[] = rawMappings.map((entry: Record<string, unknown>) => ({
      scalevHandlerId: clean(entry?.scalevHandlerId),
      mengantarAssigneeId: clean(entry?.mengantarAssigneeId),
    }));
    if (entries.length === 0 || entries.length > 100 || entries.some((entry) => !entry.scalevHandlerId || !entry.mengantarAssigneeId)) {
      return NextResponse.json({ error: "Mapping handler wajib lengkap dan maksimal 100 baris" }, { status: 400 });
    }
    if (new Set(entries.map((entry) => entry.scalevHandlerId)).size !== entries.length) {
      return NextResponse.json({ error: "Handler Scalev terduplikasi dalam permintaan" }, { status: 400 });
    }
    if (new Set(entries.map((entry) => entry.mengantarAssigneeId)).size !== entries.length) {
      return NextResponse.json({ error: "Satu user Mengantar tidak boleh dipakai oleh dua handler Scalev" }, { status: 400 });
    }

    const handlerIds = entries.map((entry) => entry.scalevHandlerId);
    const [latestHandlerRows, existingMappings, mengantarAssignees] = await Promise.all([
      prisma.inputMengantarOrder.findMany({
        where: { scalevHandlerId: { in: handlerIds } },
        distinct: ["scalevHandlerId"],
        orderBy: [{ scalevHandlerId: "asc" }, { pulledAt: "desc" }],
        select: { scalevHandlerId: true, scalevHandlerName: true, scalevHandlerEmail: true },
      }),
      prisma.inputMengantarHandlerMapping.findMany({ where: { scalevHandlerId: { in: handlerIds } } }),
      listMengantarAssignees(),
    ]);
    const sourceByHandlerId = new Map<string, { name: string; email: string | null }>();
    for (const row of latestHandlerRows) {
      const id = clean(row.scalevHandlerId);
      if (!id) continue;
      sourceByHandlerId.set(id, {
        name: clean(row.scalevHandlerName) || `Handler ${id}`,
        email: clean(row.scalevHandlerEmail) || null,
      });
    }
    for (const mapping of existingMappings) {
      if (!sourceByHandlerId.has(mapping.scalevHandlerId)) {
        sourceByHandlerId.set(mapping.scalevHandlerId, {
          name: mapping.scalevHandlerName,
          email: mapping.scalevHandlerEmail,
        });
      }
    }
    const missingHandler = entries.find((entry) => !sourceByHandlerId.has(entry.scalevHandlerId));
    if (missingHandler) return NextResponse.json({ error: "Handler Scalev belum pernah ditarik ke StockPilot" }, { status: 404 });

    const assigneeById = new Map(mengantarAssignees.map((assignee) => [assignee._id.trim(), assignee]));
    const missingAssignee = entries.find((entry) => !assigneeById.has(entry.mengantarAssigneeId));
    if (missingAssignee) return NextResponse.json({ error: "User Mengantar tujuan sudah tidak tersedia" }, { status: 409 });

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe<Array<{ locked: string }>>(
        "SELECT pg_advisory_xact_lock(hashtext('input_mengantar_cycle'))::text AS locked",
      );
      for (const entry of entries) {
        const source = sourceByHandlerId.get(entry.scalevHandlerId)!;
        const assignee = assigneeById.get(entry.mengantarAssigneeId)!;
        await tx.inputMengantarHandlerMapping.upsert({
          where: { scalevHandlerId: entry.scalevHandlerId },
          create: {
            scalevHandlerId: entry.scalevHandlerId,
            scalevHandlerName: source.name,
            scalevHandlerEmail: source.email,
            mengantarAssigneeId: entry.mengantarAssigneeId,
            mengantarAssigneeName: clean(assignee.name) || "User tanpa nama",
            mengantarAssigneeEmail: clean(assignee.email) || null,
          },
          update: {
            scalevHandlerName: source.name,
            scalevHandlerEmail: source.email,
            mengantarAssigneeId: entry.mengantarAssigneeId,
            mengantarAssigneeName: clean(assignee.name) || "User tanpa nama",
            mengantarAssigneeEmail: clean(assignee.email) || null,
          },
        });
      }

      const activeRun = await tx.inputMengantarRun.findFirst({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } });
      if (!activeRun) return { activeOrdersUpdated: 0, ordersPromoted: 0 };

      let activeOrdersUpdated = 0;
      for (const entry of entries) {
        const updated = await tx.inputMengantarOrder.updateMany({
          where: {
            runId: activeRun.id,
            scalevHandlerId: entry.scalevHandlerId,
            bucket: { notIn: ["sent", "send_uncertain"] },
          },
          data: { mengantarAssigneeId: entry.mengantarAssigneeId },
        });
        activeOrdersUpdated += updated.count;
      }

      const candidates = await tx.inputMengantarOrder.findMany({
        where: {
          runId: activeRun.id,
          scalevHandlerId: { in: handlerIds },
          bucket: "needs_review",
          needsReviewReason: "assignee_unmapped",
        },
        select: { scalevOrderId: true, notes: true, reviewedNotes: true },
      });
      const allocations = await tx.inputMengantarAllocation.findMany({
        where: {
          runId: activeRun.id,
          scalevOrderId: { in: candidates.map((candidate) => candidate.scalevOrderId) },
          status: "ALLOCATED",
        },
        select: { scalevOrderId: true },
      });
      const allocatedIds = new Set(allocations.map((allocation) => allocation.scalevOrderId));
      const promotableIds = candidates
        .filter((candidate) => allocatedIds.has(candidate.scalevOrderId) && !hasPendingNotes(candidate.notes, candidate.reviewedNotes))
        .map((candidate) => candidate.scalevOrderId);
      const promoted = promotableIds.length
        ? await tx.inputMengantarOrder.updateMany({
            where: { runId: activeRun.id, scalevOrderId: { in: promotableIds } },
            data: { bucket: "ready", needsReviewReason: null, validationNote: null },
          })
        : { count: 0 };
      return { activeOrdersUpdated, ordersPromoted: promoted.count };
    }, { timeout: 30_000, maxWait: 5_000 });

    return NextResponse.json({ success: true, mappingsSaved: entries.length, ...result });
  } catch (error) {
    console.error("Handler mapping POST error:", error);
    if (isPrismaUniqueError(error)) {
      return NextResponse.json({ error: "User Mengantar tersebut sudah dipakai oleh handler Scalev lain" }, { status: 409 });
    }
    return NextResponse.json(
      { error: "Gagal menyimpan mapping handler: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}
