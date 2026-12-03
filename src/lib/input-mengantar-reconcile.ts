import type { Prisma, PrismaClient } from "@prisma/client";
import {
  refillInputMengantarRun as realRefillInputMengantarRun,
  withInputMengantarCycleLock as realWithInputMengantarCycleLock,
  type PromotedOrder,
} from "@/lib/input-mengantar-cycle";
import { InputMengantarActionError } from "@/lib/input-mengantar-mutations";

export type ReconcileUncertainAction = "mark_sent" | "release_failed";

export type ReconcileUncertainResult = {
  orderId: string;
  bucket: "sent" | "failed";
  promoted: PromotedOrder[];
};

export type ReconcileUncertainDeps = {
  withCycleLock?: <T>(prisma: PrismaClient, fn: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>;
  refillRun?: typeof realRefillInputMengantarRun;
};

/**
 * Rekonsiliasi manual order berstatus `send_uncertain` / `sending` oleh admin:
 * - `mark_sent`: konfirmasi sudah terkirim di Mengantar & rapikan alokasinya;
 * - `release_failed`: tandai gagal dan lepas alokasi stok yang tertahan agar slot bisa terisi ulang.
 */
export async function reconcileUncertainOrder(
  prisma: PrismaClient,
  scalevOrderId: string,
  action: ReconcileUncertainAction,
  deps: ReconcileUncertainDeps = {},
): Promise<ReconcileUncertainResult> {
  const withCycleLock = deps.withCycleLock ?? realWithInputMengantarCycleLock;
  const refillRun = deps.refillRun ?? realRefillInputMengantarRun;

  return withCycleLock(prisma, async (tx) => {
    const order = await tx.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) throw new InputMengantarActionError("Order tidak ditemukan", 404);
    if (!["send_uncertain", "sending"].includes(order.bucket)) {
      throw new InputMengantarActionError("Order bukan berstatus hasil kirim belum pasti", 400);
    }

    const now = new Date();

    if (action === "mark_sent") {
      const scanned = order.resi
        ? await tx.outboundOrder.findFirst({
            where: { resi: order.resi, status: "SCANNED" },
            select: { scannedAt: true },
          })
        : null;

      await tx.inputMengantarOrder.update({
        where: { scalevOrderId },
        data: {
          bucket: "sent",
          sentAt: order.sentAt ?? scanned?.scannedAt ?? now,
          sendError: null,
        },
      });

      if (scanned) {
        await tx.inputMengantarAllocation.updateMany({
          where: { scalevOrderId, status: { in: ["ALLOCATED", "UNCERTAIN", "AWAITING_PACKING"] } },
          data: {
            status: "PACKED",
            packedAt: scanned.scannedAt ?? now,
            ...(order.resi ? { resi: order.resi } : {}),
          },
        });
      } else if (order.resi) {
        await tx.inputMengantarAllocation.updateMany({
          where: { scalevOrderId, status: { in: ["ALLOCATED", "UNCERTAIN"] } },
          data: { status: "AWAITING_PACKING", resi: order.resi, awaitingPackingAt: now },
        });
      } else {
        await tx.inputMengantarAllocation.updateMany({
          where: { scalevOrderId, status: { in: ["ALLOCATED", "UNCERTAIN"] } },
          data: { status: "RELEASED", releaseReason: "reconciled_sent_manual", releasedAt: now },
        });
        const refill = await refillRun(tx);
        return { orderId: order.orderId, bucket: "sent", promoted: refill.promoted };
      }

      return { orderId: order.orderId, bucket: "sent", promoted: [] };
    }

    await tx.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: {
        bucket: "failed",
        sendError: order.sendError
          ? `${order.sendError} [Dilepas manual]`
          : "Dilepas manual setelah cek Mengantar",
      },
    });
    await tx.inputMengantarAllocation.updateMany({
      where: { scalevOrderId, status: { in: ["UNCERTAIN", "ALLOCATED"] } },
      data: { status: "RELEASED", releaseReason: "reconciled_failed_manual", releasedAt: now },
    });
    const refill = await refillRun(tx);
    return { orderId: order.orderId, bucket: "failed", promoted: refill.promoted };
  });
}
