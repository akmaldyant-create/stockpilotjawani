import { NextResponse } from "next/server";
import { getAccess, type AccessSession } from "@/lib/access";
export type RoleGuardResult =
  | { access: AccessSession; response?: never }
  | { access?: never; response: NextResponse };

/**
 * Guard standar untuk API route handler.
 * Predicate menerima sesi akses (izin), bukan nama peran saja.
 */
export async function requireRole(
  predicate: (access: AccessSession) => boolean,
  forbiddenMessage = "Forbidden",
): Promise<RoleGuardResult> {
  const access = await getAccess();
  if (!access) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!predicate(access)) {
    return { response: NextResponse.json({ error: forbiddenMessage }, { status: 403 }) };
  }
  return { access };
}
