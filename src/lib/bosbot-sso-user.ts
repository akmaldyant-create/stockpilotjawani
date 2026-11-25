import type { BosbotSsoPayload, StokinRole } from "./bosbot-sso";
import { resolveStokinRole } from "./bosbot-sso";

export const BOSBOT_SSO_PASSWORD_PLACEHOLDER = "!bosbot-sso-managed";

export type LocalStokinUser = {
  id: string;
  name: string;
  email: string;
  role: StokinRole;
  warehouseId: string | null;
  allowedFeatures: string[];
  isActive: boolean;
};

export type BosbotSsoUserStore = {
  findByEmail(email: string): Promise<LocalStokinUser | null>;
  updateIdentity(id: string, data: { name: string; role: StokinRole }): Promise<LocalStokinUser>;
  createUser(data: {
    email: string;
    name: string;
    role: StokinRole;
    hashedPassword: string;
  }): Promise<LocalStokinUser>;
};

export async function syncBosbotSsoUser(
  payload: BosbotSsoPayload,
  store: BosbotSsoUserStore
): Promise<LocalStokinUser | null> {
  const email = payload.email.trim().toLowerCase();
  if (!email) return null;

  const displayName = (payload.name?.trim() || email);
  const targetRole = resolveStokinRole(payload);

  const existing = await store.findByEmail(email);
  if (existing) {
    if (!existing.isActive) return null;
    if (existing.role !== targetRole || existing.name !== displayName) {
      return store.updateIdentity(existing.id, { name: displayName, role: targetRole });
    }
    return existing;
  }

  try {
    return await store.createUser({
      email,
      name: displayName,
      role: targetRole,
      hashedPassword: BOSBOT_SSO_PASSWORD_PLACEHOLDER,
    });
  } catch (err) {
    // Handle concurrent first-login race condition (Prisma P2002 unique email)
    if (typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002") {
      const raced = await store.findByEmail(email);
      if (!raced || !raced.isActive) return null;
      if (raced.role !== targetRole || raced.name !== displayName) {
        return store.updateIdentity(raced.id, { name: displayName, role: targetRole });
      }
      return raced;
    }
    throw err;
  }
}
