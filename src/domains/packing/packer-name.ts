/**
 * Resolve packer display name for packing & return logs.
 * Explicit body value takes precedence (for backward-compatibility),
 * otherwise falls back to the authenticated user's account name.
 */
export function resolvePackerName(
  requestedName: string | null | undefined,
  sessionUserName: string | null | undefined,
): string | null {
  const fromBody = (requestedName ?? "").trim();
  if (fromBody) return fromBody;
  const fromSession = (sessionUserName ?? "").trim();
  return fromSession || null;
}
