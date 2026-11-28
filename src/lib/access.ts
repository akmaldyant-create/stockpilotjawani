import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import {
  isOpsOrAbove,
  isWarehouseScopedRole,
  type AppUserRole,
} from "@/lib/roles";
import { canAccessPath, effectiveFeatures } from "@/lib/features";

export type AccessSession = {
  userId: string;
  userName?: string | null;
  role: AppUserRole;
  warehouseId: string | null;
  allowedFeatures: string[];
  isActive: boolean;
};

export async function getAccess(): Promise<AccessSession | null> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return null;
  if (!session.user.isActive) return null; // user nonaktif → tolak (semua route null-check → 401)
  return {
    userId: session.user.id,
    userName: session.user.name ?? null,
    role: session.user.role,
    warehouseId: session.user.warehouseId,
    allowedFeatures: session.user.allowedFeatures ?? [],
    isActive: session.user.isActive,
  };
}

export async function requireApiAccess(
  pathname: string,
  method: string
): Promise<{ access: AccessSession; response?: never } | { access?: never; response: NextResponse }> {
  const access = await getAccess();
  if (!access) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const features = effectiveFeatures(access.role, access.allowedFeatures);
  if (!canAccessPath(features, pathname, method)) {
    return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { access };
}

/**
 * Untuk role gudang (WAREHOUSE_STAFF / PACKER): paksa pakai warehouseId dari session.
 * Untuk role lintas gudang: pakai param dari query (atau null kalau ga ada — caller decide).
 * Throw kalau role gudang tapi warehouseId session null (data inconsistent).
 */
export function scopedWarehouseId(
  access: AccessSession,
  paramWarehouseId: string | null
): string | null {
  if (isWarehouseScopedRole(access.role)) {
    if (!access.warehouseId) {
      throw new Error("Akun gudang tidak punya warehouse assignment");
    }
    return access.warehouseId;
  }
  return paramWarehouseId;
}

/** True kalau akun boleh akses resource di warehouse ini. Super Admin & Admin Ops selalu true; role gudang wajib cocok. */
export function canAccessWarehouse(
  access: AccessSession,
  warehouseId: string
): boolean {
  if (isOpsOrAbove(access.role)) return true;
  if (isWarehouseScopedRole(access.role)) {
    return Boolean(access.warehouseId) && access.warehouseId === warehouseId;
  }
  return false;
}

/** Hanya Super Admin, Admin Ops, atau Staff Gudang di gudangnya sendiri yang boleh adjust stok. */
export function canAdjustWarehouse(
  access: AccessSession,
  warehouseId: string
): boolean {
  if (isOpsOrAbove(access.role)) return true;
  return access.role === "WAREHOUSE_STAFF" && access.warehouseId === warehouseId;
}
