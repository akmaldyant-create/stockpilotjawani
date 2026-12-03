import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as realPrisma } from "@/lib/prisma";
import {
  listMengantarAssignees as realListAssignees,
  listPickupAddresses as realListPickups,
  listPickupTimeSlots as realListTimeSlots,
  planMengantarPickup as realPlanPickup,
  type PickupTimeSlot,
} from "@/lib/mengantar-create";
import { hasPendingNotes } from "@/lib/mengantar-prioritize";
import { canonicalMengantarOrigin } from "@/lib/stock-mutation";
import { validateKodeposBatch as realValidateKodepos } from "@/lib/kodepos";
import {
  closeActiveInputMengantarRun as realCloseRun,
  getActiveInputMengantarRun as realGetActiveRun,
  lockInputMengantarCycle as realLockCycle,
} from "@/lib/input-mengantar-cycle";
import { resolvePostStockGate } from "@/lib/input-mengantar-gates";
import { InputMengantarActionError } from "@/lib/input-mengantar-mutations";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import {
  DEFAULT_SEND_BATCH_DEPS,
  processSendBatchGroup,
  type BatchSummary,
  type PerOrderResult,
  type SendBatchDeps,
  type SendOrderRow,
} from "@/lib/input-mengantar-send-batch";

export type SendPorts = {
  prisma?: PrismaClient;
  withCycleLock?: <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>;
  getActiveInputMengantarRun?: typeof realGetActiveRun;
  closeActiveInputMengantarRun?: typeof realCloseRun;
  validateKodeposBatch?: typeof realValidateKodepos;
  listMengantarAssignees?: typeof realListAssignees;
  listPickupAddresses?: typeof realListPickups;
  listPickupTimeSlots?: typeof realListTimeSlots;
  planMengantarPickup?: typeof realPlanPickup;
  resolveReceiver?: SendBatchDeps["resolveReceiver"];
  ensurePickupTimeSlot?: SendBatchDeps["ensurePickupTimeSlot"];
  createBatchOrder?: SendBatchDeps["createBatchOrder"];
  changeScalevOrdersToShipped?: SendBatchDeps["changeScalevOrdersToShipped"];
  markAllocationAwaitingPacking?: SendBatchDeps["markAllocationAwaitingPacking"];
  markAllocationUncertain?: SendBatchDeps["markAllocationUncertain"];
};

export async function sendInputMengantarOrders(
  input: { scalevOrderIds: string[]; dryRunRequested: boolean; sendEnabled: boolean },
  ports: SendPorts = {},
) {
  const prisma = ports.prisma ?? realPrisma;
  const getActiveInputMengantarRun = ports.getActiveInputMengantarRun ?? realGetActiveRun;
  const closeActiveInputMengantarRun = ports.closeActiveInputMengantarRun ?? realCloseRun;
  const validateKodeposBatch = ports.validateKodeposBatch ?? realValidateKodepos;
  const listMengantarAssignees = ports.listMengantarAssignees ?? realListAssignees;
  const listPickupAddresses = ports.listPickupAddresses ?? realListPickups;
  const listPickupTimeSlots = ports.listPickupTimeSlots ?? realListTimeSlots;
  const planMengantarPickup = ports.planMengantarPickup ?? realPlanPickup;

  const withCycleLock =
    ports.withCycleLock ??
    (<T,>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      prisma.$transaction(
        async (tx) => {
          await realLockCycle(tx);
          return fn(tx);
        },
        { timeout: 30_000, maxWait: 5_000 },
      ));

  const ids = input.scalevOrderIds;
  const dryRun = input.dryRunRequested || !input.sendEnabled;
  if (ids.length === 0) throw new InputMengantarActionError("scalevOrderIds kosong", 400);

  const activeRun = await getActiveInputMengantarRun(prisma);
  if (!activeRun) throw new InputMengantarActionError("Tidak ada siklus Input Mengantar aktif", 409);

  const requestedCandidates = await prisma.inputMengantarOrder.findMany({
    where: { runId: activeRun.id, scalevOrderId: { in: ids }, bucket: "ready" },
  });
  if (requestedCandidates.length === 0) {
    return { success: true, dryRun, sent: 0, failed: 0, results: [], batches: [], note: "Tidak ada order Siap Input" };
  }

  const handlerIds = [...new Set(requestedCandidates.map((row) => row.scalevHandlerId?.trim()).filter((id): id is string => Boolean(id)))];
  const [allocations, postcodeResults, handlerMappings, liveAssignees] = await Promise.all([
    prisma.inputMengantarAllocation.findMany({
      where: { runId: activeRun.id, scalevOrderId: { in: requestedCandidates.map((row) => row.scalevOrderId) }, status: "ALLOCATED" },
    }),
    validateKodeposBatch(
      prisma,
      requestedCandidates.map((row) => ({ province: row.province, city: row.city, kecamatan: row.kecamatan, postalCode: row.postalCode })),
    ),
    prisma.inputMengantarHandlerMapping.findMany({
      where: { scalevHandlerId: { in: handlerIds } },
      select: { scalevHandlerId: true, mengantarAssigneeId: true },
    }),
    listMengantarAssignees(),
  ]);

  const allocatedIds = new Set(allocations.map((allocation) => allocation.scalevOrderId));
  const mappingByScalevHandlerId = new Map(handlerMappings.map((m) => [m.scalevHandlerId, m.mengantarAssigneeId]));
  const activeAssigneeIds = new Set(liveAssignees.map((assignee) => assignee._id.trim()).filter(Boolean));
  const gateBucketById = new Map<string, "ready" | "stok_kurang" | "bad_kodepos" | "needs_review">();
  const gateDataById = new Map<string, {
    bucket: string;
    suggestedKodepos: string | null;
    validationNote: string | null;
    needsReviewReason: string | null;
  }>();
  const assigneeIssueById = new Map<string, string | null>();

  requestedCandidates.forEach((row, index) => {
    const assigneeIssue = getStoredAssigneeIssue(row, { mappingByScalevHandlerId, activeAssigneeIds });
    assigneeIssueById.set(row.scalevOrderId, assigneeIssue);
    if (!allocatedIds.has(row.scalevOrderId)) {
      gateBucketById.set(row.scalevOrderId, "stok_kurang");
      gateDataById.set(row.scalevOrderId, { bucket: "stok_kurang", suggestedKodepos: null, validationNote: null, needsReviewReason: null });
      return;
    }
    const gate = resolvePostStockGate({
      kodeposValid: Boolean(postcodeResults[index]?.valid),
      kodeposSuggestion: postcodeResults[index]?.suggestion,
      kodeposNote: postcodeResults[index]?.note,
      pendingNotes: hasPendingNotes(row.notes, row.reviewedNotes),
      assigneeIssue,
    });
    gateBucketById.set(row.scalevOrderId, gate.bucket);
    gateDataById.set(row.scalevOrderId, {
      bucket: gate.bucket,
      suggestedKodepos: gate.suggestedKodepos,
      validationNote: gate.validationNote,
      needsReviewReason: gate.needsReviewReason,
    });
  });

  const divertedRows = requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) !== "ready");
  let proceedRows: SendOrderRow[] = requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "ready");
  const diverted = {
    stokKurang: requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "stok_kurang").length,
    badKodepos: requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "bad_kodepos").length,
    needsReview: requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "needs_review").length,
    assigneeUnmapped: requestedCandidates.filter(
      (row) => gateBucketById.get(row.scalevOrderId) === "needs_review" && Boolean(assigneeIssueById.get(row.scalevOrderId)),
    ).length,
  };

  if (!dryRun) {
    const proceedIds = proceedRows.map((row) => row.scalevOrderId);
    const claimedIds = await withCycleLock(async (tx) => {
      const currentRun = await tx.inputMengantarRun.findFirst({
        where: { status: "ACTIVE" },
        orderBy: { startedAt: "desc" },
      });
      if (!currentRun || currentRun.id !== activeRun.id) {
        throw new InputMengantarActionError("Siklus Input Mengantar sudah berubah. Muat ulang halaman.", 409);
      }

      for (const row of divertedRows) {
        const data = gateDataById.get(row.scalevOrderId)!;
        await tx.inputMengantarOrder.updateMany({
          where: { runId: activeRun.id, scalevOrderId: row.scalevOrderId, bucket: "ready" },
          data,
        });
      }

      if (proceedIds.length === 0) return new Set<string>();
      const stillReady = await tx.inputMengantarOrder.findMany({
        where: { runId: activeRun.id, scalevOrderId: { in: proceedIds }, bucket: "ready" },
        select: { scalevOrderId: true },
      });
      if (stillReady.length === 0) {
        throw new InputMengantarActionError(
          "Pengiriman untuk order ini sedang diproses oleh permintaan lain. Muat ulang halaman untuk melihat status terbaru.",
          409,
        );
      }
      const stillReadyIds = stillReady.map((r) => r.scalevOrderId);
      await tx.inputMengantarOrder.updateMany({
        where: { runId: activeRun.id, scalevOrderId: { in: stillReadyIds }, bucket: "ready" },
        data: { bucket: "sending" },
      });
      return new Set(stillReadyIds);
    });
    proceedRows = proceedRows.filter((row) => claimedIds.has(row.scalevOrderId));
  }

  if (proceedRows.length === 0) {
    return {
      success: true,
      dryRun,
      sent: 0,
      failed: 0,
      results: [],
      batches: [],
      diverted,
      note: "Semua order tertahan di salah satu gerbang, tidak ada yang dikirim",
    };
  }

  const groups = new Map<string, SendOrderRow[]>();
  for (const r of proceedRows) {
    const key = JSON.stringify([canonicalMengantarOrigin(r.origin) ?? "", r.courier ?? ""]);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }

  const pickupSchedule = planMengantarPickup();
  let pickups;
  try {
    pickups = await listPickupAddresses();
  } catch (error) {
    if (!dryRun) {
      await prisma.inputMengantarOrder.updateMany({
        where: { scalevOrderId: { in: proceedRows.map((r) => r.scalevOrderId) }, bucket: "sending" },
        data: { bucket: "ready" },
      });
    }
    throw error;
  }

  let timeSlots: PickupTimeSlot[] = [];
  if (!dryRun) {
    try {
      timeSlots = await listPickupTimeSlots();
    } catch (error) {
      console.warn("Input Mengantar list pickup time warning:", error);
    }
  }
  const timeSlotByPickupId = new Map<string, Promise<PickupTimeSlot>>();

  const batchDeps: SendBatchDeps = {
    prisma,
    resolveReceiver: ports.resolveReceiver ?? DEFAULT_SEND_BATCH_DEPS.resolveReceiver,
    ensurePickupTimeSlot: ports.ensurePickupTimeSlot ?? DEFAULT_SEND_BATCH_DEPS.ensurePickupTimeSlot,
    createBatchOrder: ports.createBatchOrder ?? DEFAULT_SEND_BATCH_DEPS.createBatchOrder,
    changeScalevOrdersToShipped: ports.changeScalevOrdersToShipped ?? DEFAULT_SEND_BATCH_DEPS.changeScalevOrdersToShipped,
    markAllocationAwaitingPacking: ports.markAllocationAwaitingPacking ?? DEFAULT_SEND_BATCH_DEPS.markAllocationAwaitingPacking,
    markAllocationUncertain: ports.markAllocationUncertain ?? DEFAULT_SEND_BATCH_DEPS.markAllocationUncertain,
  };

  const results: PerOrderResult[] = [];
  const batches: BatchSummary[] = [];

  for (const [key, groupRows] of groups) {
    const [origin, courier] = JSON.parse(key) as [string, string];
    const outcome = await processSendBatchGroup({
      origin,
      courier,
      groupRows,
      dryRun,
      pickups,
      timeSlots,
      pickupSchedule,
      timeSlotByPickupId,
      deps: batchDeps,
    });
    results.push(...outcome.results);
    batches.push(outcome.batch);
  }

  const sent = results.filter((x) => x.ok).length;
  const failed = results.filter((x) => !x.ok).length;
  const cycleClosed = !dryRun && failed === 0 && sent === requestedCandidates.length
    ? Boolean(await closeActiveInputMengantarRun(prisma))
    : false;
  const note =
    dryRun && !input.dryRunRequested
      ? "MODE UJI: order TIDAK dibuat. Aktifkan env INPUT_MENGANTAR_SEND_ENABLED=1 untuk kirim sungguhan."
      : undefined;
  console.info("[input-mengantar] send summary", {
    dryRun,
    requested: ids.length,
    eligible: proceedRows.length,
    valid: sent,
    failed,
    batches: batches.map((batch) => ({ origin: batch.origin, courier: batch.courier, count: batch.count, ok: batch.ok })),
    pickupSchedule,
    diverted,
  });
  return { success: true, dryRun, sent, failed, results, batches, pickupSchedule, diverted, note, cycleClosed };
}
