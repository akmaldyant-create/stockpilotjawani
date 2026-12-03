import type { InputMengantarOrder, Prisma, PrismaClient } from "@prisma/client";
import { validateKodeposBatch } from "@/lib/kodepos";
import {
  classifyOrdersForSendDetailed,
  type OrderForStockCheck,
  type StockAllocation,
} from "@/lib/mengantar-stock-check";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import { resolvePostStockGate } from "@/lib/input-mengantar-gates";

type DbClient = PrismaClient | Prisma.TransactionClient;

export async function lockInputMengantarCycle(tx: Prisma.TransactionClient): Promise<void> {
  // pg_advisory_xact_lock returns PostgreSQL `void`. Prisma cannot deserialize
  // `void` through $queryRaw, so cast the ignored result to a supported type.
  await tx.$queryRawUnsafe<Array<{ locked: string }>>(
    "SELECT pg_advisory_xact_lock(hashtext('input_mengantar_cycle'))::text AS locked",
  );
}

export async function withInputMengantarCycleLock<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await lockInputMengantarCycle(tx);
      return fn(tx);
    },
    { timeout: 30_000, maxWait: 5_000 },
  );
}

export type PromotedOrder = {
  scalevOrderId: string;
  orderId: string;
  bucket: string;
};

function stockKey(productId: string, warehouseId: string): string {
  return `${productId}_${warehouseId}`;
}

function pendingNotes(row: Pick<InputMengantarOrder, "notes" | "reviewedNotes">): boolean {
  const notes = row.notes?.trim() ?? "";
  return notes !== "" && notes !== (row.reviewedNotes?.trim() ?? "");
}

function toStockInput(row: InputMengantarOrder): OrderForStockCheck {
  return {
    scalevOrderId: row.scalevOrderId,
    orderId: row.orderId,
    origin: row.origin,
    goodsDesc: row.goodsDesc,
    quantity: row.quantity,
    lineItems: row.lineItems,
    storeId: row.storeId,
    confirmedAt: row.confirmedAt,
    paymentMethod: row.paymentMethod,
    receiverScoreRate: row.receiverScoreRate,
  };
}

/** Kapasitas yang sudah dipakai order Mengantar sukses tetapi belum discan Packing. */
export async function getAwaitingPackingStock(db: DbClient): Promise<Map<string, number>> {
  const [allocations, pendingOutbound] = await Promise.all([
    db.inputMengantarAllocation.findMany({
      where: { status: { in: ["AWAITING_PACKING", "UNCERTAIN"] } },
      include: { items: true },
    }),
    // Legacy + channel lain: sebelum tabel alokasi ada, OutboundOrder PENDING sudah menjadi
    // komitmen Packing. Semua channel ikut dihitung karena memakai Inventory fisik yang sama.
    db.outboundOrder.findMany({ where: { status: "PENDING" }, include: { items: true } }),
  ]);
  const reserved = new Map<string, number>();
  const allocationResis = new Set<string>();
  for (const allocation of allocations) {
    if (allocation.resi) allocationResis.add(allocation.resi);
    for (const item of allocation.items) {
      const key = stockKey(item.productId, allocation.warehouseId);
      reserved.set(key, (reserved.get(key) ?? 0) + item.quantity);
    }
  }
  for (const outbound of pendingOutbound) {
    if (allocationResis.has(outbound.resi)) continue; // resi sama jangan dihitung dua kali
    // Belum punya gudang = belum memegang stok gudang mana pun.
    if (!outbound.warehouseId) continue;
    for (const item of outbound.items) {
      const key = stockKey(item.productId, outbound.warehouseId);
      reserved.set(key, (reserved.get(key) ?? 0) + item.quantity);
    }
  }
  return reserved;
}

async function addActiveRunAllocations(db: DbClient, runId: string, reserved: Map<string, number>): Promise<void> {
  const allocations = await db.inputMengantarAllocation.findMany({
    where: { runId, status: "ALLOCATED" },
    include: { items: true },
  });
  for (const allocation of allocations) {
    for (const item of allocation.items) {
      const key = stockKey(item.productId, allocation.warehouseId);
      reserved.set(key, (reserved.get(key) ?? 0) + item.quantity);
    }
  }
}

export async function getActiveInputMengantarRun(db: DbClient) {
  return db.inputMengantarRun.findFirst({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } });
}

/** Memulai tarikan baru. Alokasi run lama yang belum terkirim dilepas, Inventory tidak berubah. */
export async function startInputMengantarRun(prisma: PrismaClient, reason = "manual_pull") {
  return prisma.$transaction(async (tx) => {
    await lockInputMengantarCycle(tx);
    const activeRuns = await tx.inputMengantarRun.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
    const activeIds = activeRuns.map((run) => run.id);
    if (activeIds.length > 0) {
      const now = new Date();
      await tx.inputMengantarAllocation.updateMany({
        where: { runId: { in: activeIds }, status: "ALLOCATED" },
        data: { status: "RELEASED", releaseReason: reason, releasedAt: now },
      });
      await tx.inputMengantarRun.updateMany({
        where: { id: { in: activeIds } },
        data: { status: "CLOSED", closeReason: reason, closedAt: now },
      });
    }
    return tx.inputMengantarRun.create({ data: { status: "ACTIVE" } });
  });
}

export async function saveRunAllocation(
  db: DbClient,
  runId: string,
  row: Pick<InputMengantarOrder, "scalevOrderId" | "orderId">,
  allocation: StockAllocation,
): Promise<void> {
  await db.inputMengantarAllocation.upsert({
    where: { runId_scalevOrderId: { runId, scalevOrderId: row.scalevOrderId } },
    create: {
      runId,
      scalevOrderId: row.scalevOrderId,
      orderId: row.orderId,
      warehouseId: allocation.warehouseId,
      status: "ALLOCATED",
      items: { create: allocation.items },
    },
    update: {
      orderId: row.orderId,
      warehouseId: allocation.warehouseId,
      status: "ALLOCATED",
      releaseReason: null,
      releasedAt: null,
      items: { deleteMany: {}, create: allocation.items },
    },
  });
}

/**
 * Mengisi kapasitas yang masih tersisa tanpa mengacak pemenang yang sudah dialokasikan.
 * Kandidat hanya order Masalah Stok pada run aktif; pemenang baru tetap melewati kodepos
 * dan notes serta mapping CS sebelum boleh masuk Siap Input.
 */
export async function refillInputMengantarRun(db: DbClient, requestedRunId?: string): Promise<{
  runId: string | null;
  considered: number;
  promoted: PromotedOrder[];
}> {
  const run = requestedRunId
    ? await db.inputMengantarRun.findFirst({ where: { id: requestedRunId, status: "ACTIVE" } })
    : await getActiveInputMengantarRun(db);
  if (!run) return { runId: null, considered: 0, promoted: [] };

  const rows = await db.inputMengantarOrder.findMany({ where: { runId: run.id, bucket: "stok_kurang" } });
  if (rows.length === 0) return { runId: run.id, considered: 0, promoted: [] };

  const reserved = await getAwaitingPackingStock(db);
  await addActiveRunAllocations(db, run.id, reserved);
  const detailed = await classifyOrdersForSendDetailed(db as PrismaClient, rows.map(toStockInput), { reservedStock: reserved });
  const proceedRows = rows.filter((row) => detailed.classification.get(row.scalevOrderId)?.status === "proceed");
  const kodepos = await validateKodeposBatch(
    db as PrismaClient,
    proceedRows.map((row) => ({ province: row.province, city: row.city, kecamatan: row.kecamatan, postalCode: row.postalCode })),
  );
  const kodeposById = new Map(proceedRows.map((row, index) => [row.scalevOrderId, kodepos[index]]));

  const promoted: PromotedOrder[] = [];
  for (const row of rows) {
    const stock = detailed.classification.get(row.scalevOrderId);
    if (stock?.status !== "proceed") {
      if (stock?.status === "stok_kurang") {
        const nextSuggestedWarehouse = stock.reason === "gudang_mismatch" ? stock.suggestedWarehouse : null;
        const dirty =
          row.validationNote !== stock.note ||
          row.needsReviewReason !== stock.reason ||
          row.suggestedWarehouse !== nextSuggestedWarehouse;
        if (dirty) {
          await db.inputMengantarOrder.update({
            where: { scalevOrderId: row.scalevOrderId },
            data: {
              validationNote: stock.note,
              needsReviewReason: stock.reason,
              suggestedWarehouse: nextSuggestedWarehouse,
            },
          });
        }
      }
      continue;
    }

    const allocation = detailed.allocations.get(row.scalevOrderId);
    if (!allocation) throw new Error(`Alokasi ${row.orderId} tidak terbentuk`);
    await saveRunAllocation(db, run.id, row, allocation);

    const code = kodeposById.get(row.scalevOrderId);
    const assigneeIssue = getStoredAssigneeIssue(row);
    const gate = resolvePostStockGate({
      kodeposValid: Boolean(code?.valid),
      kodeposSuggestion: code?.suggestion,
      kodeposNote: code?.note,
      pendingNotes: pendingNotes(row),
      assigneeIssue,
    });
    await db.inputMengantarOrder.update({
      where: { scalevOrderId: row.scalevOrderId },
      data: gate,
    });
    promoted.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, bucket: gate.bucket });
  }

  return { runId: run.id, considered: rows.length, promoted };
}

export async function excludeAndRefillInputMengantar(prisma: PrismaClient, scalevOrderId: string) {
  return prisma.$transaction(async (tx) => {
    await lockInputMengantarCycle(tx);
    const run = await tx.inputMengantarRun.findFirst({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } });
    if (!run) throw new Error("Tidak ada siklus Input Mengantar aktif");
    const order = await tx.inputMengantarOrder.findFirst({ where: { scalevOrderId, runId: run.id } });
    if (!order) throw new Error("Order tidak ditemukan pada siklus aktif");
    if (order.bucket === "sent") throw new Error("Order sudah terkirim");

    const now = new Date();
    await tx.inputMengantarOrder.update({ where: { scalevOrderId }, data: { bucket: "excluded" } });
    await tx.inputMengantarAllocation.updateMany({
      where: { runId: run.id, scalevOrderId, status: "ALLOCATED" },
      data: { status: "RELEASED", releaseReason: "excluded", releasedAt: now },
    });
    const refill = await refillInputMengantarRun(tx, run.id);
    return { orderId: order.orderId, ...refill };
  }, { timeout: 30_000, maxWait: 5_000 });
}

export async function markAllocationAwaitingPacking(
  db: DbClient,
  scalevOrderId: string,
  resi: string,
): Promise<void> {
  const result = await db.inputMengantarAllocation.updateMany({
    where: { scalevOrderId, status: { in: ["ALLOCATED", "UNCERTAIN"] } },
    data: { status: "AWAITING_PACKING", resi, awaitingPackingAt: new Date() },
  });
  if (result.count !== 1) throw new Error(`Alokasi aktif untuk order ${scalevOrderId} tidak ditemukan`);
}

export async function markAllocationUncertain(
  db: DbClient,
  scalevOrderId: string,
  resi?: string | null,
): Promise<void> {
  await db.inputMengantarAllocation.updateMany({
    where: { scalevOrderId, status: "ALLOCATED" },
    data: { status: "UNCERTAIN", ...(resi ? { resi } : {}) },
  });
}

/** Tutup data aktif. Riwayat sent dan alokasi menunggu Packing tetap disimpan. */
export async function closeActiveInputMengantarRun(prisma: PrismaClient, reason = "send_completed") {
  return prisma.$transaction(async (tx) => {
    await lockInputMengantarCycle(tx);
    const run = await tx.inputMengantarRun.findFirst({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } });
    if (!run) return null;
    const now = new Date();
    await tx.inputMengantarAllocation.updateMany({
      where: { runId: run.id, status: "ALLOCATED" },
      data: { status: "RELEASED", releaseReason: reason, releasedAt: now },
    });
    await tx.inputMengantarRun.update({
      where: { id: run.id },
      data: { status: "CLOSED", closeReason: reason, closedAt: now },
    });
    return run.id;
  });
}

/** Dipanggil di dalam transaksi Packing setelah outflow dan status SCANNED berhasil. */
export async function markInputMengantarAllocationPacked(
  db: DbClient,
  resi: string,
  packedAt: Date,
): Promise<number> {
  const result = await db.inputMengantarAllocation.updateMany({
    where: { resi, status: { in: ["AWAITING_PACKING", "UNCERTAIN"] } },
    data: { status: "PACKED", packedAt },
  });
  await db.inputMengantarOrder.updateMany({
    where: { resi, bucket: { in: ["send_uncertain", "sending"] } },
    data: { bucket: "sent", sentAt: packedAt, sendError: null },
  });
  return result.count;
}
