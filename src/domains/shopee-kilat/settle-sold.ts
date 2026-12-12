import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeResi } from "@/lib/rts-courier-rules";
import { chunkArray, isMissingKilatTableError, isShopeeKilatWarehouseName } from "@/lib/shopee-kilat";
import { InsufficientStockError, recordOutflow } from "@/lib/stock-mutation";

export interface KilatParcelRecord {
  id: string;
  resi: string;
  status: string;
  virtualWarehouseId: string;
  virtualWarehouseName: string;
  items: { productId: string; quantity: number }[];
}

export interface SettleKilatEntry {
  parcelId: string;
  resi: string;
  virtualWarehouseId: string;
  soldDate: Date;
  shopeeOrderNo: string | null;
  items: { productId: string; quantity: number }[];
}

export interface SettleKilatResult {
  settled: number;
  alreadySold: number;
  shortStockResis: string[];
}

class AlreadySettledError extends Error {}
class InvalidVirtualWarehouseError extends Error {}

export interface SettleKilatDb {
  $transaction: <T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    opts?: { timeout?: number; maxWait?: number },
  ) => Promise<T>;
}

/**
 * Ambil seluruh ShopeeKilatParcel berdasarkan daftar resi (di-chunk per 1000 agar
 * aman di Cloudflare Workers Postgres). Key map = resi uppercase/normalized.
 */
export async function loadShopeeKilatResiMap(
  rawResis: readonly string[],
): Promise<Map<string, KilatParcelRecord>> {
  const unique = [...new Set(rawResis.map(normalizeResi).filter(Boolean))];
  const map = new Map<string, KilatParcelRecord>();
  if (unique.length === 0) return map;

  try {
    for (const batch of chunkArray(unique, 1000)) {
      const rows = await prisma.shopeeKilatParcel.findMany({
        where: { resi: { in: batch } },
        select: {
          id: true,
          resi: true,
          status: true,
          virtualWarehouseId: true,
          virtualWarehouse: { select: { name: true } },
          items: { select: { productId: true, quantity: true } },
        },
      });
      for (const row of rows) {
        map.set(normalizeResi(row.resi), {
          id: row.id,
          resi: row.resi,
          status: row.status,
          virtualWarehouseId: row.virtualWarehouseId,
          virtualWarehouseName: row.virtualWarehouse.name,
          items: row.items,
        });
      }
    }
  } catch (err) {
    if (isMissingKilatTableError(err)) return map;
    throw err;
  }
  return map;
}

/**
 * Selesaikan penjualan parcel Shopee Kilat yang laku di Excel Order.all:
 *   1. Ubah status IN_CONSIGNMENT → SOLD secara atomik (idempotent bila re-upload).
 *   2. Potong Inventory gudang virtual "Shopee Kilat" + catat StockMutation (HPP) via recordOutflow.
 *      Tidak pernah memotong gudang fisik.
 */
export async function settleShopeeKilatSold(
  entries: readonly SettleKilatEntry[],
  deps?: { db?: SettleKilatDb; virtualWarehouseNames?: ReadonlyMap<string, string> },
): Promise<SettleKilatResult> {
  const db = deps?.db ?? (prisma as unknown as SettleKilatDb);
  let settled = 0;
  let alreadySold = 0;
  const shortStockResis: string[] = [];

  for (const entry of entries) {
    if (entry.items.length === 0) continue;

    const knownWhName = deps?.virtualWarehouseNames?.get(entry.virtualWarehouseId);
    if (knownWhName && !isShopeeKilatWarehouseName(knownWhName)) {
      continue;
    }

    try {
      await db.$transaction(async (tx) => {
        if (!knownWhName) {
          const wh = await tx.warehouse.findUnique({
            where: { id: entry.virtualWarehouseId },
            select: { name: true },
          });
          if (!wh || !isShopeeKilatWarehouseName(wh.name)) {
            throw new InvalidVirtualWarehouseError();
          }
        }

        const claimed = await tx.shopeeKilatParcel.updateMany({
          where: { id: entry.parcelId, status: "IN_CONSIGNMENT" },
          data: {
            status: "SOLD",
            shopeeOrderNo: entry.shopeeOrderNo,
            soldAt: entry.soldDate,
          },
        });
        if (claimed.count !== 1) throw new AlreadySettledError();

        for (const item of entry.items) {
          await recordOutflow(
            item.productId,
            entry.virtualWarehouseId,
            entry.soldDate,
            item.quantity,
            tx,
          );
        }
      }, { timeout: 30_000, maxWait: 5_000 });
      settled++;
    } catch (err) {
      if (err instanceof AlreadySettledError) {
        alreadySold++;
      } else if (err instanceof InsufficientStockError) {
        shortStockResis.push(entry.resi);
      } else if (err instanceof InvalidVirtualWarehouseError) {
        continue;
      } else {
        throw err;
      }
    }
  }

  return { settled, alreadySold, shortStockResis };
}
