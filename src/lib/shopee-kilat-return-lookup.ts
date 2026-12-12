import { canAccessWarehouse, type AccessSession } from "@/lib/access";
import { findStoredResi, foldedResiEquals, normalizeResi } from "@/lib/rts-courier-rules";
import {
  isMissingKilatTableError,
  SHOPEE_KILAT_CHANNEL_RTS,
  SHOPEE_KILAT_CHANNEL_UNSOLD,
  SHOPEE_KILAT_RETURN_WAREHOUSE_NAME,
} from "@/lib/shopee-kilat";

const KILAT_INCLUDE = {
  items: { include: { product: { select: { id: true, sku: true, name: true } } } },
} as const;

export interface ShopeeKilatLookupRow {
  id: string;
  resi: string;
  status: string;
  fromWarehouseId: string | null;
  items: { productId: string; quantity: number; product: { sku: string; name: string } }[];
}

export interface ShopeeKilatReturnLookupDb {
  shopeeKilatParcel: {
    findUnique: (args: {
      where: { resi: string };
      include: typeof KILAT_INCLUDE;
    }) => Promise<ShopeeKilatLookupRow | null>;
    findFirst?: (args: {
      where: { resi: { equals: string; mode: "insensitive" } };
      include: typeof KILAT_INCLUDE;
    }) => Promise<ShopeeKilatLookupRow | null>;
  };
  warehouse: {
    findFirst?: (args: {
      where: { name: { equals: string; mode: "insensitive" }; isActive: boolean };
      select: { id: true; name: true };
    }) => Promise<{ id: string; name: string } | null>;
    findMany: (args: unknown) => Promise<{ id: string; name: string }[]>;
  };
}

export type KilatLookupResult = { status: number; body: Record<string, unknown> };

async function findActiveDepokWarehouse(
  db: ShopeeKilatReturnLookupDb,
): Promise<{ id: string; name: string } | null> {
  if (db.warehouse.findFirst) {
    return db.warehouse.findFirst({
      where: {
        name: { equals: SHOPEE_KILAT_RETURN_WAREHOUSE_NAME, mode: "insensitive" },
        isActive: true,
      },
      select: { id: true, name: true },
    });
  }
  const warehouses = await db.warehouse.findMany({ where: { isActive: true } });
  return (
    warehouses.find(
      (w) => w.name.trim().toLowerCase() === SHOPEE_KILAT_RETURN_WAREHOUSE_NAME.toLowerCase(),
    ) ?? null
  );
}

/**
 * Lookup khusus resi Shopee Kilat saat scan retur.
 * Semua retur fisik (tak laku 21–30 hari maupun RTS pembeli) selalu diarahkan ke Gudang Depok.
 */
export async function lookupShopeeKilatReturn(
  resiRaw: string,
  access: AccessSession,
  db: ShopeeKilatReturnLookupDb,
): Promise<KilatLookupResult | null> {
  const resi = normalizeResi(resiRaw);
  if (!resi) return null;

  let parcel: ShopeeKilatLookupRow | null = null;
  try {
    parcel = await findStoredResi(
      resi,
      () => db.shopeeKilatParcel.findUnique({ where: { resi }, include: KILAT_INCLUDE }),
      () =>
        db.shopeeKilatParcel.findFirst?.({
          where: { resi: foldedResiEquals(resi) },
          include: KILAT_INCLUDE,
        }) ?? Promise.resolve(null),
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

  const depok = await findActiveDepokWarehouse(db);
  if (!depok) {
    return {
      status: 409,
      body: { error: "Gudang Depok tidak ditemukan atau tidak aktif untuk menerima retur." },
    };
  }
  if (!canAccessWarehouse(access, depok.id)) {
    return { status: 404, body: { error: "Resi tidak ditemukan" } };
  }

  const isUnsold = parcel.status === "IN_CONSIGNMENT";
  return {
    status: 200,
    body: {
      source: isUnsold ? "shopee_kilat_unsold" : "shopee_kilat_rts",
      returnKind: isUnsold ? "UNSOLD" : "RTS",
      resi: parcel.resi,
      channel: isUnsold ? SHOPEE_KILAT_CHANNEL_UNSOLD : SHOPEE_KILAT_CHANNEL_RTS,
      warehouseId: depok.id,
      warehouse: depok.name,
      items: parcel.items.map((item) => ({
        productId: item.productId,
        sku: item.product.sku,
        name: item.product.name,
        quantity: item.quantity,
      })),
    },
  };
}
