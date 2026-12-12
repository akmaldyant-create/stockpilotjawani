import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  SHOPEE_KILAT_RETURN_WAREHOUSE_NAME,
  SHOPEE_KILAT_WAREHOUSE_NAME,
} from "@/lib/shopee-kilat";
import { invalidateWarehouseCache } from "@/lib/warehouse-cache";

type DbClient = Prisma.TransactionClient | typeof prisma;

export async function ensureShopeeKilatWarehouse(
  db: DbClient = prisma,
): Promise<{ id: string; name: string }> {
  const existing = await db.warehouse.findFirst({
    where: {
      name: { equals: SHOPEE_KILAT_WAREHOUSE_NAME, mode: "insensitive" },
    },
    select: { id: true, name: true, isActive: true },
  });

  if (existing) {
    if (!existing.isActive) {
      await db.warehouse.update({
        where: { id: existing.id },
        data: { isActive: true },
      });
      invalidateWarehouseCache();
    }
    return { id: existing.id, name: existing.name };
  }

  const created = await db.warehouse.upsert({
    where: { name: SHOPEE_KILAT_WAREHOUSE_NAME },
    update: { isActive: true },
    create: {
      id: "wh_shopee_kilat",
      name: SHOPEE_KILAT_WAREHOUSE_NAME,
      city: "Virtual / Hub Shopee",
      address: "Gudang konsinyasi virtual Shopee Pengiriman Kilat",
      isActive: true,
    },
    select: { id: true, name: true },
  });
  invalidateWarehouseCache();
  return created;
}

export async function findDepokWarehouse(
  db: DbClient = prisma,
): Promise<{ id: string; name: string } | null> {
  return db.warehouse.findFirst({
    where: {
      name: { equals: SHOPEE_KILAT_RETURN_WAREHOUSE_NAME, mode: "insensitive" },
      isActive: true,
    },
    select: { id: true, name: true },
  });
}
