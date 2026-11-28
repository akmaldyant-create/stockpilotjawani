import type { AccessSession } from "@/lib/access";
import { OWNER_PACKING_WAREHOUSE_NAME } from "@/lib/packing-scan-warehouse";
import { isOpsOrAbove, isWarehouseScopedRole } from "@/lib/roles";
import { prisma } from "@/lib/prisma";

/** Gudang akun yang sedang scan. Staff Gudang & Packer pakai gudang tugasnya. Super Admin & Admin Ops selalu Kediri. */
export async function loadAccountPackingWarehouse(access: AccessSession) {
  if (isWarehouseScopedRole(access.role)) {
    if (!access.warehouseId) return null;
    return prisma.warehouse.findFirst({
      where: { id: access.warehouseId, isActive: true },
      select: { id: true, name: true },
    });
  }
  if (isOpsOrAbove(access.role)) {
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
