import type { PrismaClient } from "@prisma/client";
import { refillInputMengantarRun, withInputMengantarCycleLock } from "@/lib/input-mengantar-cycle";
import { canonicalMengantarOrigin } from "@/lib/stock-mutation";

export class InputMengantarActionError extends Error {
  status: 400 | 404 | 409;

  constructor(message: string, status: 400 | 404 | 409) {
    super(message);
    this.name = "InputMengantarActionError";
    this.status = status;
  }
}

export async function fixGudangAndRefill(
  prisma: PrismaClient,
  scalevOrderId: string,
  warehouseNameInput: string | null,
): Promise<{ bucket: string; origin: string }> {
  return withInputMengantarCycleLock(prisma, async (tx) => {
    const activeRun = await tx.inputMengantarRun.findFirst({
      where: { status: "ACTIVE" },
      orderBy: { startedAt: "desc" },
    });
    const order = await tx.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) throw new InputMengantarActionError("Order tidak ditemukan", 404);
    if (!activeRun || order.runId !== activeRun.id) {
      throw new InputMengantarActionError(
        "Siklus order ini sudah ditutup. Order akan dinilai lagi pada tarikan berikutnya.",
        409,
      );
    }
    if (
      order.bucket !== "stok_kurang" ||
      !["gudang_mismatch", "origin_unrecognized"].includes(order.needsReviewReason ?? "")
    ) {
      throw new InputMengantarActionError("Order ini bukan kasus gudang salah/tidak dikenali", 400);
    }

    const target = warehouseNameInput ?? order.suggestedWarehouse;
    if (!target) throw new InputMengantarActionError("Pilih gudang tujuan dulu", 400);

    const warehouse = await tx.warehouse.findUnique({ where: { name: target } });
    if (!warehouse || !warehouse.isActive) {
      throw new InputMengantarActionError(`Gudang "${target}" tidak dikenali/aktif`, 400);
    }

    const canonicalOrigin = canonicalMengantarOrigin(warehouse.name) ?? warehouse.name;
    await tx.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: { origin: canonicalOrigin },
    });
    await refillInputMengantarRun(tx, activeRun.id);
    const updated = await tx.inputMengantarOrder.findUniqueOrThrow({ where: { scalevOrderId } });
    return { bucket: updated.bucket, origin: canonicalOrigin };
  });
}

export async function restoreAndRefill(
  prisma: PrismaClient,
  scalevOrderId: string,
): Promise<{ bucket: string }> {
  return withInputMengantarCycleLock(prisma, async (tx) => {
    const activeRun = await tx.inputMengantarRun.findFirst({
      where: { status: "ACTIVE" },
      orderBy: { startedAt: "desc" },
    });
    const order = await tx.inputMengantarOrder.findUnique({ where: { scalevOrderId } });
    if (!order) throw new InputMengantarActionError("Order tidak ditemukan", 404);
    if (order.bucket !== "excluded") {
      throw new InputMengantarActionError("Order bukan di keranjang Dihapus", 400);
    }
    if (!activeRun || order.runId !== activeRun.id) {
      throw new InputMengantarActionError(
        "Siklus order ini sudah ditutup. Order akan dinilai lagi pada tarikan berikutnya.",
        409,
      );
    }

    await tx.inputMengantarOrder.update({
      where: { scalevOrderId },
      data: { bucket: "stok_kurang" },
    });
    await refillInputMengantarRun(tx, activeRun.id);
    const updated = await tx.inputMengantarOrder.findUniqueOrThrow({ where: { scalevOrderId } });
    return { bucket: updated.bucket };
  });
}
