import type { AccessSession } from "@/lib/access";
import { OWNER_PACKING_WAREHOUSE_NAME } from "@/lib/packing-scan-warehouse";
import { prisma } from "@/lib/prisma";

/** Gudang akun yang sedang scan. Staf pakai gudang tugasnya. Owner selalu Kediri. */
export async function loadAccountPackingWarehouse(access: AccessSession) {
  if (access.role === "WAREHOUSE_STAFF") {
    if (!access.warehouseId) return null;
    return prisma.warehouse.findFirst({
      where: { id: access.warehouseId, isActive: true },
      select: { id: true, name: true },
    });
  }
  if (access.role === "OWNER") {
    return prisma.warehouse.findFirst({
      where: {
        name: { equals: OWNER_PACKING_WAREHOUSE_NAME, mode: "insensitive" },
        isActive: true,
      },
      select: { id: true, name: true },
    });
  }
  return null;
}
