import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export type AccessSession = {
  userId: string;
  role: "OWNER" | "WAREHOUSE_STAFF" | "HEAD_ADVERTISER";
  warehouseId: string | null;
};

export async function getAccess(): Promise<AccessSession | null> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return null;
  return {
    userId: session.user.id,
    role: session.user.role,
    warehouseId: session.user.warehouseId,
  };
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
