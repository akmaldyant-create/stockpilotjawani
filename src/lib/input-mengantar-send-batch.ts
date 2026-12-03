import type { InputMengantarOrder, Prisma, PrismaClient } from "@prisma/client";
import {
  buildMengantarPayment,
  createBatchOrder,
  ensurePickupTimeSlot,
  formatMengantarParcelContent,
  normalizeMengantarPhone,
  pickPickupByName,
  resolveReceiver,
  type MengantarAddress,
  type MengantarOrderPayload,
  type MengantarPickupSchedule,
  type PickupTimeSlot,
} from "@/lib/mengantar-create";
import { markAllocationAwaitingPacking, markAllocationUncertain } from "@/lib/input-mengantar-cycle";
import { scalevOrderIdsEligibleForShipped } from "@/lib/input-mengantar-shipping";
import { changeScalevOrdersToShipped } from "@/lib/scalev-client";

export type SendOrderRow = InputMengantarOrder;

export type PerOrderResult = {
  scalevOrderId: string;
  orderId: string;
  ok: boolean;
  resi?: string | null;
  error?: string;
};

export type BatchSummary = {
  origin: string;
  courier: string;
  count: number;
  batchId?: string;
  ok: boolean;
  error?: string;
};

type ResolvedPayload =
  | { ok: true; row: SendOrderRow; payload: MengantarOrderPayload; destinationCode: string }
  | { ok: false; row: SendOrderRow; error: string };

export type SendBatchDeps = {
  prisma: PrismaClient;
  resolveReceiver: typeof resolveReceiver;
  ensurePickupTimeSlot: typeof ensurePickupTimeSlot;
  createBatchOrder: typeof createBatchOrder;
  changeScalevOrdersToShipped: typeof changeScalevOrdersToShipped;
  markAllocationAwaitingPacking: (
    db: PrismaClient | Prisma.TransactionClient,
    scalevOrderId: string,
    resi: string,
  ) => Promise<void>;
  markAllocationUncertain: (
    db: PrismaClient | Prisma.TransactionClient,
    scalevOrderId: string,
    resi?: string | null,
  ) => Promise<void>;
};

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      out[index] = await mapper(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

async function revertClaimedToReady(
  prisma: PrismaClient,
  scalevOrderIds: string[],
): Promise<void> {
  if (scalevOrderIds.length === 0) return;
  await prisma.inputMengantarOrder.updateMany({
    where: { scalevOrderId: { in: scalevOrderIds }, bucket: "sending" },
    data: { bucket: "ready" },
  });
}

export async function processSendBatchGroup(params: {
  origin: string;
  courier: string;
  groupRows: SendOrderRow[];
  dryRun: boolean;
  pickups: MengantarAddress[];
  timeSlots: PickupTimeSlot[];
  pickupSchedule: MengantarPickupSchedule;
  timeSlotByPickupId: Map<string, Promise<PickupTimeSlot>>;
  deps: SendBatchDeps;
}): Promise<{ results: PerOrderResult[]; batch: BatchSummary }> {
  const { origin, courier, groupRows, dryRun, pickups, timeSlots, pickupSchedule, timeSlotByPickupId, deps } = params;
  const { prisma } = deps;
  const results: PerOrderResult[] = [];
  const pickup = pickPickupByName(pickups, origin);

  if (!pickup) {
    const msg = `Pickup untuk gudang "${origin || "-"}" tidak ketemu`;
    for (const r of groupRows) results.push({ scalevOrderId: r.scalevOrderId, orderId: r.orderId, ok: false, error: msg });
    if (!dryRun) {
      await prisma.inputMengantarOrder.updateMany({
        where: { scalevOrderId: { in: groupRows.map((r) => r.scalevOrderId) } },
        data: { bucket: "failed", sendError: msg },
      });
    }
    return { results, batch: { origin: origin || "-", courier: courier || "-", count: groupRows.length, ok: false, error: "pickup tidak ketemu" } };
  }

  if (!courier) {
    for (const r of groupRows) results.push({ scalevOrderId: r.scalevOrderId, orderId: r.orderId, ok: false, error: "Kurir kosong" });
    if (!dryRun) {
      await revertClaimedToReady(prisma, groupRows.map((r) => r.scalevOrderId));
    }
    return { results, batch: { origin: origin || "-", courier: "-", count: groupRows.length, ok: false, error: "kurir kosong" } };
  }

  const resolved = await mapWithConcurrency(groupRows, 8, async (r): Promise<ResolvedPayload> => {
    try {
      if (!r.postalCode) return { ok: false, row: r, error: "kodepos kosong" };
      const receiver = await deps.resolveReceiver({ postalCode: r.postalCode, kecamatan: r.kecamatan, city: r.city });
      if (!receiver) return { ok: false, row: r, error: "alamat tujuan tidak ketemu di Mengantar" };

      const isCod = r.paymentMethod === "cod";
      const payment = buildMengantarPayment(isCod, r.codAmount);
      const weightKg = Math.max(1, Math.ceil((r.weight ?? 1000) / 1000));
      return {
        ok: true,
        row: r,
        destinationCode: receiver.destinationCode,
        payload: {
          customerName: r.receiverName ?? "-",
          customerPhone: normalizeMengantarPhone(r.receiverPhone ?? ""),
          customerAddress: r.address ?? "-",
          customerAddressDataId: receiver.autofillId,
          assignee: r.mengantarAssigneeId!,
          ...payment,
          parcelContent: formatMengantarParcelContent(r.lineItems, r.goodsDesc),
          destinationMark: r.orderId,
          deliveryInstruction: "",
          dontIncludeSubdistrict: true,
          weight: weightKg,
          quantity: r.quantity ?? 1,
        },
      };
    } catch (error) {
      return { ok: false, row: r, error: error instanceof Error ? error.message : "Gagal resolve penerima" };
    }
  });

  const payloadRows = resolved.filter((item): item is Extract<ResolvedPayload, { ok: true }> => item.ok);
  const resolveFailures = resolved.filter((item): item is Extract<ResolvedPayload, { ok: false }> => !item.ok);
  for (const failure of resolveFailures) {
    results.push({ scalevOrderId: failure.row.scalevOrderId, orderId: failure.row.orderId, ok: false, error: failure.error });
  }
  if (!dryRun && resolveFailures.length > 0) {
    await Promise.all(
      resolveFailures.map((failure) =>
        prisma.inputMengantarOrder.update({
          where: { scalevOrderId: failure.row.scalevOrderId },
          data: { bucket: "failed", sendError: failure.error },
        }),
      ),
    );
  }

  if (payloadRows.length === 0) {
    return {
      results,
      batch: { origin, courier, count: groupRows.length, ok: false, error: "semua order di grup gagal resolve" },
    };
  }

  if (dryRun) {
    for (const { row } of payloadRows) {
      results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: true, error: `DRYRUN: payload valid; pickup ${pickupSchedule.label}` });
    }
    return { results, batch: { origin, courier, count: payloadRows.length, ok: true } };
  }

  let timeId: string;
  try {
    let slotPromise = timeSlotByPickupId.get(pickup._id);
    if (!slotPromise) {
      slotPromise = deps.ensurePickupTimeSlot(timeSlots, pickup._id, pickupSchedule);
      timeSlotByPickupId.set(pickup._id, slotPromise);
    }
    timeId = (await slotPromise)._id;
  } catch (error) {
    const msg = `Jadwal pickup ${pickupSchedule.label} untuk ${origin} gagal dibuat: ${error instanceof Error ? error.message : "Unknown error"}`;
    await revertClaimedToReady(prisma, payloadRows.map(({ row }) => row.scalevOrderId));
    for (const { row } of payloadRows) results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
    return { results, batch: { origin, courier, count: payloadRows.length, ok: false, error: msg } };
  }

  let batchRes: Awaited<ReturnType<typeof createBatchOrder>>;
  try {
    batchRes = await deps.createBatchOrder({
      courier,
      pickupAddressId: pickup._id,
      timeId,
      orders: payloadRows.map((p) => p.payload),
    });
  } catch (error) {
    const msg = `HASIL TIDAK PASTI — jangan kirim ulang sebelum cek Mengantar: ${error instanceof Error ? error.message : "Unknown error"}`;
    for (const { row } of payloadRows) results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
    await prisma.inputMengantarOrder.updateMany({
      where: { scalevOrderId: { in: payloadRows.map((p) => p.row.scalevOrderId) } },
      data: { bucket: "send_uncertain", sendError: msg },
    });
    await Promise.all(payloadRows.map(({ row }) => deps.markAllocationUncertain(prisma, row.scalevOrderId)));
    return { results, batch: { origin, courier, count: payloadRows.length, ok: false, error: msg } };
  }

  if (!batchRes.success) {
    const msg = `Batch gagal: ${JSON.stringify(batchRes.errors ?? batchRes.raw).slice(0, 300)}`;
    for (const { row } of payloadRows) results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
    await prisma.inputMengantarOrder.updateMany({
      where: { scalevOrderId: { in: payloadRows.map((p) => p.row.scalevOrderId) } },
      data: { bucket: "failed", sendError: msg },
    });
    return { results, batch: { origin, courier, count: payloadRows.length, ok: false, error: msg, batchId: batchRes.batch_id } };
  }

  const scalevShippedCandidates = scalevOrderIdsEligibleForShipped(
    payloadRows.map(({ row }, index) => ({
      scalevOrderId: row.scalevOrderId,
      resi: batchRes.data[index]?.cnote_no ?? null,
    })),
  );
  let scalevShippedIds = new Set<string>();
  let scalevStatusError: string | null = null;
  if (scalevShippedCandidates.length > 0) {
    try {
      scalevShippedIds = await deps.changeScalevOrdersToShipped(scalevShippedCandidates);
    } catch (error) {
      scalevStatusError = error instanceof Error ? error.message : "Unknown error";
    }
  }

  for (let i = 0; i < payloadRows.length; i++) {
    const { row } = payloadRows[i];
    const created = batchRes.data[i];
    const resi = created?.cnote_no?.trim() || null;
    if (created && resi) {
      if (!scalevShippedIds.has(row.scalevOrderId)) {
        const msg = scalevStatusError
          ? `Mengantar sudah memberi resi ${resi}, tetapi status shipped di Scalev gagal: ${scalevStatusError}`
          : `Mengantar sudah memberi resi ${resi}, tetapi Scalev belum mengonfirmasi status shipped untuk order ${row.orderId}`;
        await Promise.allSettled([
          prisma.inputMengantarOrder.update({
            where: { scalevOrderId: row.scalevOrderId },
            data: { bucket: "send_uncertain", resi, destinationCode: created.DESTINATION_CODE ?? null, sendError: msg },
          }),
          deps.markAllocationUncertain(prisma, row.scalevOrderId, resi),
        ]);
        results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, resi, error: msg });
        continue;
      }
      try {
        await prisma.$transaction(async (tx) => {
          await tx.inputMengantarOrder.update({
            where: { scalevOrderId: row.scalevOrderId },
            data: { bucket: "sent", resi, sentAt: new Date(), sendError: null, destinationCode: created.DESTINATION_CODE ?? null },
          });
          await deps.markAllocationAwaitingPacking(tx, row.scalevOrderId, resi);
        });
        results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: true, resi });
      } catch (error) {
        const msg = `Mengantar sudah memberi resi ${resi} dan Scalev sudah shipped, tetapi pencatatan StockPilot gagal: ${error instanceof Error ? error.message : "Unknown error"}`;
        await Promise.allSettled([
          prisma.inputMengantarOrder.update({
            where: { scalevOrderId: row.scalevOrderId },
            data: { bucket: "send_uncertain", resi, sendError: msg },
          }),
          deps.markAllocationUncertain(prisma, row.scalevOrderId, resi),
        ]);
        results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, resi, error: msg });
      }
    } else {
      const msg = `Tidak ada di response create (cek batch ${batchRes.batch_id ?? "-"} di dashboard Mengantar)`;
      await prisma.inputMengantarOrder.update({
        where: { scalevOrderId: row.scalevOrderId },
        data: { bucket: "send_uncertain", sendError: msg },
      });
      await deps.markAllocationUncertain(prisma, row.scalevOrderId);
      results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
    }
  }

  const payloadIds = new Set(payloadRows.map(({ row }) => row.scalevOrderId));
  const groupFailed = results.some((result) => payloadIds.has(result.scalevOrderId) && !result.ok);
  return {
    results,
    batch: {
      origin,
      courier,
      count: payloadRows.length,
      ok: !groupFailed,
      batchId: batchRes.batch_id,
      error: groupFailed ? "Sebagian order belum berhasil ditandai shipped di Scalev atau dicatat di StockPilot" : undefined,
    },
  };
}

export const DEFAULT_SEND_BATCH_DEPS: Omit<SendBatchDeps, "prisma"> = {
  resolveReceiver,
  ensurePickupTimeSlot,
  createBatchOrder,
  changeScalevOrdersToShipped,
  markAllocationAwaitingPacking,
  markAllocationUncertain,
};
