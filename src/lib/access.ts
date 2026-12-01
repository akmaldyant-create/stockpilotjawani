import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { can, toSubject } from "@/lib/permissions";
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
  /** Peran efektif. Kosong pada objek uji lama; dihitung dari `role` bila belum diisi. */
  roleKey?: string;
  permissions?: readonly string[];
  warehouseScoped?: boolean;
  warehouseId: string | null;
  allowedFeatures: string[];
  isActive: boolean;
};

export async function getAccess(): Promise<AccessSession | null> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return null;
  if (!session.user.isActive) return null; // user nonaktif → tolak (semua route null-check → 401)
  const subject = toSubject(session.user);
  return {
    userId: session.user.id,
    userName: session.user.name ?? null,
    role: session.user.role,
    roleKey: subject?.roleKey ?? session.user.role,
    permissions: subject?.permissions ?? [],
    warehouseScoped: subject?.warehouseScoped ?? false,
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
  const features = effectiveFeatures(access, access.allowedFeatures);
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
  if (isWarehouseScopedRole(access)) {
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
  if (isOpsOrAbove(access)) return true;
  if (isWarehouseScopedRole(access)) {
    return Boolean(access.warehouseId) && access.warehouseId === warehouseId;
  }
  return false;
}

/** Adjust butuh stock.adjust. warehouse.all boleh semua gudang; selain itu hanya gudang sendiri. */
export function canAdjustWarehouse(
  access: AccessSession,
  warehouseId: string
): boolean {
  if (!can(access, "stock.adjust")) return false;
  if (can(access, "warehouse.all")) return true;
  return Boolean(access.warehouseId) && access.warehouseId === warehouseId;
}
