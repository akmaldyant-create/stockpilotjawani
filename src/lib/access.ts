import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { canAccessPath, effectiveFeatures } from "@/lib/features";

export type AccessSession = {
  userId: string;
  userName?: string | null;
  role: "OWNER" | "WAREHOUSE_STAFF" | "HEAD_ADVERTISER" | "FINANCE" | "STOCK_VIEWER";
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
 * Untuk STAFF: paksa pakai warehouseId dari session.
 * Untuk OWNER: pakai param dari query (atau null kalau ga ada — caller decide).
 * Throw kalau STAFF tapi warehouseId session null (data inconsistent).
 */
export function scopedWarehouseId(
  access: AccessSession,
  paramWarehouseId: string | null
): string | null {
  if (access.role === "WAREHOUSE_STAFF") {
    if (!access.warehouseId) {
      throw new Error("STAFF tidak punya warehouse assignment");
    }
    return access.warehouseId;
  }
  return paramWarehouseId;
}

/** True kalau STAFF boleh akses resource di warehouse ini. OWNER selalu true. */
export function canAccessWarehouse(
  access: AccessSession,
  warehouseId: string
): boolean {
  if (access.role === "OWNER") return true;
  return access.warehouseId === warehouseId;
}

/** Viewer stok tidak pernah boleh melakukan mutasi, walau request dibuat langsung. */
export function canAdjustWarehouse(
  access: AccessSession,
  warehouseId: string
): boolean {
  if (access.role === "OWNER") return true;
  return access.role === "WAREHOUSE_STAFF" && access.warehouseId === warehouseId;
}
