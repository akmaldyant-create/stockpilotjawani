import {
  BOSBOT_SSO_INVALID_ROLE,
  BOSBOT_SSO_MISSING_WAREHOUSE,
  readStokinAppRole,
  type BosbotSsoPayload,
  type StokinRole,
} from "./bosbot-sso";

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
  updateRole(id: string, role: StokinRole): Promise<LocalStokinUser>;
};

export type BosbotSsoRoleRejection = {
  status: typeof BOSBOT_SSO_INVALID_ROLE | typeof BOSBOT_SSO_MISSING_WAREHOUSE;
};

export async function resolveBosbotSsoUser(
  payload: BosbotSsoPayload,
  store: BosbotSsoUserStore
): Promise<LocalStokinUser | BosbotSsoRoleRejection | null> {
  const email = payload.email.trim().toLowerCase();
  if (!email) return null;

  const role = readStokinAppRole(payload);
  if (!role) return { status: BOSBOT_SSO_INVALID_ROLE };

  const existing = await store.findByEmail(email);
  if (!existing || !existing.isActive) return null;

  if (role === "WAREHOUSE_STAFF" && !existing.warehouseId) {
    return { status: BOSBOT_SSO_MISSING_WAREHOUSE };
  }

  if (existing.role === role) return existing;

  const updated = await store.updateRole(existing.id, role);
  return {
    ...updated,
    name: existing.name,
    warehouseId: existing.warehouseId,
    allowedFeatures: existing.allowedFeatures,
  };
}
