import type { ReturnCondition } from "@prisma/client";
import { canAccessWarehouse, type AccessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { findStoredResi, foldedResiEquals, normalizeResi } from "@/lib/rts-courier-rules";
import {
  isMissingKilatTableError,
  SHOPEE_KILAT_CHANNEL_RTS,
  SHOPEE_KILAT_CHANNEL_UNSOLD,
} from "@/lib/shopee-kilat";
import { recordInflow } from "@/lib/stock-mutation";
import { findDepokWarehouse } from "./warehouses";

export interface ReturnItemInput {
  productId: string;
  quantity: number;
}

export type KilatReturnProcessResult =
  | { status: 201; body: { success: true; returnKind: "UNSOLD" | "RTS"; returnLog: unknown } }
  | { status: 404 | 409; body: { error: string } };

class ReturnClaimConflictError extends Error {}
class ConsignmentBalanceShortError extends Error {}

/**
 * Tangani penyimpanan retur jika resi berasal dari ShopeeKilatParcel.
 * Mengembalikan null bila resi bukan Shopee Kilat (caller lanjut ke alur reguler).
 */
export async function tryProcessShopeeKilatReturn(input: {
  resiRaw: string;
  condition: ReturnCondition;
  packedByName: string | null;
  notes: string | null;
  items: ReturnItemInput[];
  access: AccessSession;
}): Promise<KilatReturnProcessResult | null> {
  const resi = normalizeResi(input.resiRaw);
  if (!resi) return null;

  const include = {
    items: { select: { productId: true, quantity: true } },
  } as const;

  let parcel: {
    id: string;
    resi: string;
    status: string;
    virtualWarehouseId: string;
    items: { productId: string; quantity: number }[];
  } | null = null;
  try {
    parcel = await findStoredResi(
      resi,
      () => prisma.shopeeKilatParcel.findUnique({ where: { resi }, include }),
      () =>
        prisma.shopeeKilatParcel.findFirst({
          where: { resi: foldedResiEquals(resi) },
          include,
        }),
    );
  } catch (err) {
    if (isMissingKilatTableError(err)) return null;
    throw err;
  }
  if (!parcel) return null;

  if (parcel.status === "PENDING_SEND") {
    return {
      status: 409,
      body: { error: "Resi Shopee Kilat ini belum pernah di-scan kirim titipan." },
    };
  }
  if (parcel.status === "RETURNED_UNSOLD" || parcel.status === "RETURNED_RTS") {
    return {
      status: 409,
      body: { error: "Resi Shopee Kilat ini sudah pernah di-scan retur sebelumnya." },
    };
  }

  const depok = await findDepokWarehouse();
  if (!depok) {
    return {
      status: 409,
      body: { error: "Gudang Depok tidak ditemukan atau tidak aktif untuk menerima retur." },
    };
  }
  if (!canAccessWarehouse(input.access, depok.id)) {
    return { status: 404, body: { error: "Resi tidak ditemukan" } };
  }

  const isUnsold = parcel.status === "IN_CONSIGNMENT";
  const expectedFromStatus = isUnsold ? "IN_CONSIGNMENT" : "SOLD";
  const nextStatus = isUnsold ? "RETURNED_UNSOLD" : "RETURNED_RTS";
  const channel = isUnsold ? SHOPEE_KILAT_CHANNEL_UNSOLD : SHOPEE_KILAT_CHANNEL_RTS;
  const now = new Date();
  const returnItems = input.items.length > 0 ? input.items : parcel.items;

  try {
    const returnLog = await prisma.$transaction(async (tx) => {
      const claimed = await tx.shopeeKilatParcel.updateMany({
        where: { id: parcel.id, status: expectedFromStatus },
        data: {
          status: nextStatus,
          returnedAt: now,
          returnWarehouseId: depok.id,
        },
      });
      if (claimed.count !== 1) throw new ReturnClaimConflictError();

      const log = await tx.returnLog.create({
        data: {
          resi: parcel.resi,
          channel,
          warehouseId: depok.id,
          condition: input.condition,
          packedByName: input.packedByName,
          notes:
            input.notes ??
            (isUnsold ? "Retur tak laku Shopee Kilat (21–30 hari)" : "Retur pembeli Shopee Kilat"),
          items: {
            create: returnItems.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          },
        },
        include: {
          items: { include: { product: { select: { sku: true, name: true } } } },
          warehouse: { select: { name: true } },
        },
      });

      await tx.shopeeKilatParcel.update({
        where: { id: parcel.id },
        data: { returnLogId: log.id },
      });

      if (isUnsold) {
        // Cabang A — Retur Tak Laku: pindahkan Inventory Shopee Kilat → Depok TANPA StockMutation (bukan HPP).
        for (const sentItem of parcel.items) {
          const dec = await tx.inventory.updateMany({
            where: {
              productId: sentItem.productId,
              warehouseId: parcel.virtualWarehouseId,
              quantity: { gte: sentItem.quantity },
            },
            data: { quantity: { decrement: sentItem.quantity } },
          });
          if (dec.count === 0) throw new ConsignmentBalanceShortError();

          await tx.stockMovement.create({
            data: {
              productId: sentItem.productId,
              warehouseId: parcel.virtualWarehouseId,
              userId: input.access.userId,
              type: "OUT",
              quantity: sentItem.quantity,
              reference: parcel.resi,
              note: "Retur tak laku Shopee Kilat keluar dari hub ke Depok",
            },
          });
        }

        if (input.condition === "GOOD" || input.condition === "DIFFERENT") {
          for (const item of returnItems) {
            await tx.inventory.upsert({
              where: {
                productId_warehouseId: { productId: item.productId, warehouseId: depok.id },
              },
              create: { productId: item.productId, warehouseId: depok.id, quantity: item.quantity },
              update: { quantity: { increment: item.quantity } },
            });
            await tx.stockMovement.create({
              data: {
                productId: item.productId,
                warehouseId: depok.id,
                userId: input.access.userId,
                type: "IN",
                quantity: item.quantity,
                reference: parcel.resi,
                note: "Retur tak laku Shopee Kilat masuk Depok (tanpa HPP)",
              },
            });
          }
        }
      } else if (input.condition === "GOOD" || input.condition === "DIFFERENT") {
        // Cabang B — Retur Pembeli (RTS): catat recordInflow ke Depok (Inventory + StockMutation HPP).
        for (const item of returnItems) {
          await recordInflow(item.productId, depok.id, now, item.quantity, tx);
        }
      }

      return log;
    }, { timeout: 30_000, maxWait: 5_000 });

    return {
      status: 201,
      body: {
        success: true,
        returnKind: isUnsold ? "UNSOLD" : "RTS",
        returnLog,
      },
    };
  } catch (err) {
    if (err instanceof ReturnClaimConflictError) {
      return {
        status: 409,
        body: { error: "Resi Shopee Kilat ini sudah pernah di-scan retur sebelumnya." },
      };
    }
    if (err instanceof ConsignmentBalanceShortError) {
      return {
        status: 409,
        body: { error: "Saldo stok virtual Shopee Kilat untuk resi ini tidak mencukupi." },
      };
    }
    throw err;
  }
}
