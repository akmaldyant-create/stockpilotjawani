import { prisma } from "@/lib/prisma";
import { findStoredResi, foldedResiEquals, normalizeResi } from "@/lib/rts-courier-rules";
import { isShopeeKilatWarehouseName } from "@/lib/shopee-kilat";

export interface KilatShortageItem {
  productId: string;
  sku: string;
  name: string;
  required: number;
  available: number;
}

export type ScanSendResult =
  | {
      ok: true;
      parcel: {
        id: string;
        resi: string;
        reservationNo: string | null;
        warehouseId: string;
        warehouseName: string;
        sentAt: Date;
        items: { productId: string; sku: string; name: string; quantity: number }[];
      };
    }
  | {
      ok: false;
      status: number;
      error: string;
      shortages?: KilatShortageItem[];
    };

class AlreadySentError extends Error {}
class ShortConsignmentStockError extends Error {
  items: KilatShortageItem[];
  constructor(items: KilatShortageItem[]) {
    super("Stok gudang asal tidak mencukupi");
    this.items = items;
  }
}

export async function scanSendShopeeKilatParcel(input: {
  resiRaw: string;
  fromWarehouseId: string;
  userId: string;
  packedByName: string;
}): Promise<ScanSendResult> {
  const resi = normalizeResi(input.resiRaw);
  if (!resi) return { ok: false, status: 400, error: "Nomor resi tidak boleh kosong." };
  if (!input.fromWarehouseId) {
    return { ok: false, status: 400, error: "Gudang pengirim belum dipilih." };
  }

  const fromWarehouse = await prisma.warehouse.findFirst({
    where: { id: input.fromWarehouseId, isActive: true },
    select: { id: true, name: true },
  });
  if (!fromWarehouse || isShopeeKilatWarehouseName(fromWarehouse.name)) {
    return {
      ok: false,
      status: 400,
      error: "Gudang pengirim harus gudang fisik aktif (bukan Shopee Kilat).",
    };
  }

  const include = {
    items: { include: { product: { select: { id: true, sku: true, name: true } } } },
    fromWarehouse: { select: { name: true } },
  } as const;

  const parcel = await findStoredResi(
    resi,
    () => prisma.shopeeKilatParcel.findUnique({ where: { resi }, include }),
    () =>
      prisma.shopeeKilatParcel.findFirst({
        where: { resi: foldedResiEquals(resi) },
        include,
      }),
  );

  if (!parcel) {
    return {
      ok: false,
      status: 404,
      error: "Resi tidak ditemukan di antrian Shopee Kilat. Upload PDF resinya dulu di menu Upload.",
    };
  }

  if (parcel.status !== "PENDING_SEND") {
    const whInfo = parcel.fromWarehouse?.name ? ` dari ${parcel.fromWarehouse.name}` : "";
    return {
      ok: false,
      status: 409,
      error: `Resi ${parcel.resi} sudah pernah dikirim${whInfo} (status: ${parcel.status}).`,
    };
  }

  if (parcel.fromWarehouseId === parcel.virtualWarehouseId || fromWarehouse.id === parcel.virtualWarehouseId) {
    return { ok: false, status: 400, error: "Gudang pengirim tidak valid." };
  }

  if (parcel.items.length === 0) {
    return {
      ok: false,
      status: 409,
      error: `Resi ${parcel.resi} belum memiliki mapping produk yang valid.`,
    };
  }

  const needByProduct = new Map<string, { sku: string; name: string; qty: number }>();
  for (const item of parcel.items) {
    const cur = needByProduct.get(item.productId);
    if (cur) cur.qty += item.quantity;
    else needByProduct.set(item.productId, { sku: item.product.sku, name: item.product.name, qty: item.quantity });
  }

  const now = new Date();

  try {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.shopeeKilatParcel.updateMany({
        where: { id: parcel.id, status: "PENDING_SEND" },
        data: {
          status: "IN_CONSIGNMENT",
          fromWarehouseId: fromWarehouse.id,
          scannedById: input.userId,
          packedByName: input.packedByName,
          sentAt: now,
        },
      });
      if (claimed.count !== 1) throw new AlreadySentError();

      const invs = await tx.inventory.findMany({
        where: {
          warehouseId: fromWarehouse.id,
          productId: { in: [...needByProduct.keys()] },
        },
        select: { productId: true, quantity: true },
      });
      const availMap = new Map(invs.map((inv) => [inv.productId, inv.quantity]));

      const shortages: KilatShortageItem[] = [];
      for (const [productId, meta] of needByProduct.entries()) {
        const available = availMap.get(productId) ?? 0;
        if (available < meta.qty) {
          shortages.push({
            productId,
            sku: meta.sku,
            name: meta.name,
            required: meta.qty,
            available,
          });
        }
      }
      if (shortages.length > 0) throw new ShortConsignmentStockError(shortages);

      for (const [productId, meta] of needByProduct.entries()) {
        const dec = await tx.inventory.updateMany({
          where: {
            warehouseId: fromWarehouse.id,
            productId,
            quantity: { gte: meta.qty },
          },
          data: { quantity: { decrement: meta.qty } },
        });
        if (dec.count === 0) {
          throw new ShortConsignmentStockError([
            { productId, sku: meta.sku, name: meta.name, required: meta.qty, available: 0 },
          ]);
        }

        await tx.inventory.upsert({
          where: {
            productId_warehouseId: { productId, warehouseId: parcel.virtualWarehouseId },
          },
          create: { productId, warehouseId: parcel.virtualWarehouseId, quantity: meta.qty },
          update: { quantity: { increment: meta.qty } },
        });

        await tx.stockMovement.createMany({
          data: [
            {
              productId,
              warehouseId: fromWarehouse.id,
              userId: input.userId,
              type: "OUT",
              quantity: meta.qty,
              reference: parcel.resi,
              note: "Kirim titipan ke Shopee Kilat",
            },
            {
              productId,
              warehouseId: parcel.virtualWarehouseId,
              userId: input.userId,
              type: "IN",
              quantity: meta.qty,
              reference: parcel.resi,
              note: `Titipan Shopee Kilat dari ${fromWarehouse.name}`,
            },
          ],
        });
      }
    }, { timeout: 30_000, maxWait: 5_000 });
  } catch (err) {
    if (err instanceof AlreadySentError) {
      return { ok: false, status: 409, error: `Resi ${parcel.resi} sudah di-scan sebelumnya.` };
    }
    if (err instanceof ShortConsignmentStockError) {
      return {
        ok: false,
        status: 409,
        error: `Stok di ${fromWarehouse.name} tidak mencukupi untuk kirim titipan.`,
        shortages: err.items,
      };
    }
    throw err;
  }

  return {
    ok: true,
    parcel: {
      id: parcel.id,
      resi: parcel.resi,
      reservationNo: parcel.reservationNo,
      warehouseId: fromWarehouse.id,
      warehouseName: fromWarehouse.name,
      sentAt: now,
      items: parcel.items.map((i) => ({
        productId: i.productId,
        sku: i.product.sku,
        name: i.product.name,
        quantity: i.quantity,
      })),
    },
  };
}
