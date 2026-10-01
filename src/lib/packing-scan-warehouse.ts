import type { AccessSession } from "@/lib/access";

/** Owner packing hanya di gudang ini. Tidak ada pilihan gudang di layar scan. */
export const OWNER_PACKING_WAREHOUSE_NAME = "Kediri";

export const SCAN_TIME_WAREHOUSE_LABEL = "Ditentukan saat scan";

export type ScanWarehouseDecision =
  | { ok: true; warehouseId: string }
  | { ok: false; error: string };

/**
 * Gudang yang stoknya berkurang saat scan.
 * Pesanan yang sudah punya gudang wajib sama dengan gudang akun.
 * Pesanan Shopee tanpa gudang memakai gudang akun (owner = Kediri).
 */
export function resolveScanWarehouse(input: {
  role: AccessSession["role"];
  accountWarehouseId: string | null;
  accountWarehouseName: string | null;
  orderWarehouseId: string | null;
  orderWarehouseName: string | null;
  channel: string;
}): ScanWarehouseDecision {
  if (input.role !== "OWNER" && input.role !== "WAREHOUSE_STAFF") {
    return { ok: false, error: "Akun ini tidak bisa scan packing. Cek gudangnya lagi." };
  }
  if (!input.accountWarehouseId) {
    const name = input.role === "OWNER" ? OWNER_PACKING_WAREHOUSE_NAME : "akun ini";
    return { ok: false, error: `Gudang ${name} belum siap. Cek gudangnya lagi.` };
  }

  if (input.orderWarehouseId) {
    if (input.orderWarehouseId !== input.accountWarehouseId) {
      const orderName = input.orderWarehouseName ?? "lain";
      const accountName = input.accountWarehouseName ?? "ini";
      return {
        ok: false,
        error: `Pesanan ini untuk gudang ${orderName}. Akun kamu gudang ${accountName}. Cek gudangnya lagi.`,
      };
    }
    return { ok: true, warehouseId: input.orderWarehouseId };
  }

  if (input.channel === "shopee") {
    return { ok: true, warehouseId: input.accountWarehouseId };
  }

  return { ok: false, error: "Pesanan ini belum punya gudang. Cek gudangnya lagi." };
}

/** Satu resi satu gudang. Beda atau ada yang kosong → dikunci saat scan. */
export function mergeOutboundWarehouse(current: string | null, next: string | null): string | null {
  if (current !== next) return null;
  return current;
}

/**
 * Filter antrian packing.
 * Staf melihat gudangnya sendiri, plus Shopee yang belum punya gudang.
 * Owner tetap melihat semua, kecuali sedang memfilter satu gudang.
 */
export function packingListWarehouseWhere(input: {
  role: AccessSession["role"];
  staffWarehouseId: string | null;
  requestedWarehouseId: string | null;
  status: string;
}): Record<string, unknown> | null {
  if (input.role === "WAREHOUSE_STAFF") {
    if (!input.staffWarehouseId) return { id: { in: [] } };
    if (input.status === "PENDING") {
      return {
        OR: [
          { warehouseId: input.staffWarehouseId },
          { warehouseId: null, channel: "shopee" },
        ],
      };
    }
    return { warehouseId: input.staffWarehouseId };
  }
  if (input.requestedWarehouseId) return { warehouseId: input.requestedWarehouseId };
  return null;
}
