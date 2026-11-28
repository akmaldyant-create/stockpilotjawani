import { NextResponse } from "next/server";
import { getAccess, type AccessSession } from "@/lib/access";
import type { AppUserRole } from "@/lib/roles";

export type RoleGuardResult =
  | { access: AccessSession; response?: never }
  | { access?: never; response: NextResponse };

/**
 * Guard standar untuk API route handler.
 * Memastikan user aktif terautentikasi dan lolos predicate role.
 */
export async function requireRole(
  predicate: (role: AppUserRole) => boolean,
  forbiddenMessage = "Forbidden",
): Promise<RoleGuardResult> {
  const access = await getAccess();
  if (!access) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!predicate(access.role)) {
    return { response: NextResponse.json({ error: forbiddenMessage }, { status: 403 }) };
  }
  return { access };
}
