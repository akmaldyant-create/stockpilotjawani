import { randomBytes } from "node:crypto";
import { hash } from "bcryptjs";
import {
  BOSBOT_SSO_INVALID_ROLE,
  BOSBOT_SSO_MISSING_WAREHOUSE,
  readStokinAppRole,
  type BosbotSsoPayload,
  type StokinRole,
} from "./bosbot-sso";
import {
  isLegacyRoleKey,
  LEGACY_WAREHOUSE_SCOPED,
} from "./permissions";
import { enumRoleForKey } from "./roles";

/** Kebijakan login password lokal (ketat saat Bosbot HQ SSO aktif). */
export function canUseCredentialsLogin(input: {
  isActive: boolean;
  warehouseId: string | null;
  catalog: RoleCatalogRecord | null;
  roleKey: string;
  ssoEnabled: boolean;
}): boolean {
  if (!input.isActive) return false;
  if (input.catalog && !input.catalog.active) return false;
  const scoped = input.catalog
    ? input.catalog.warehouseScoped
    : (isLegacyRoleKey(input.roleKey) && LEGACY_WAREHOUSE_SCOPED[input.roleKey]);
  if (scoped && !input.warehouseId) return false;
  if (input.ssoEnabled) {
    return input.catalog?.assignableFromHq === false;
  }
  return true;
}

const BCRYPT_ROUNDS = 10;

export type RoleCatalogRecord = {
  key: string;
  active: boolean;
  assignableFromHq: boolean;
  warehouseScoped: boolean;
};

export type LocalStokinUser = {
  id: string;
  name: string;
  email: string;
  role: StokinRole;
  /** Kosong pada akun yang belum ditulis ulang. Peran efektif = roleKey ?? role. */
  roleKey?: string | null;
  warehouseId: string | null;
  allowedFeatures: string[];
  isActive: boolean;
};

export type BosbotSsoUserCreate = {
  email: string;
  name: string;
  role: StokinRole;
  roleKey: string;
  hashedPassword: string;
  allowedFeatures: string[];
  createdById: null;
  isActive: true;
  warehouseId: string | null;
};

export type BosbotSsoUserStore = {
  findByEmail(email: string): Promise<LocalStokinUser | null>;
  updateRole(id: string, roleKey: string): Promise<LocalStokinUser>;
  create(input: BosbotSsoUserCreate): Promise<LocalStokinUser>;
  findRole(key: string): Promise<RoleCatalogRecord | null>;
};

export type BosbotSsoRoleRejection = {
  status: typeof BOSBOT_SSO_INVALID_ROLE | typeof BOSBOT_SSO_MISSING_WAREHOUSE;
};

function nameFromClaim(payload: BosbotSsoPayload, email: string): string {
  const claimed = typeof payload.name === "string" ? payload.name.trim() : "";
  if (claimed) return claimed;
  const local = email.split("@")[0]?.trim() ?? "";
  return local || email;
}

function isEmailUniqueConflict(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2002",
  );
}

async function hashUnstoredPassword(): Promise<string> {
  const secret = randomBytes(32).toString("base64url");
  return hash(secret, BCRYPT_ROUNDS);
}

function needsWarehouse(roleKey: string, catalog: RoleCatalogRecord | null): boolean {
  if (catalog?.active) return catalog.warehouseScoped;
  if (isLegacyRoleKey(roleKey)) return LEGACY_WAREHOUSE_SCOPED[roleKey];
  return false;
}

function effectiveStoredRole(user: LocalStokinUser): string {
  const key = user.roleKey?.trim();
  return key || user.role;
}

async function settleExisting(
  existing: LocalStokinUser,
  roleKey: string,
  warehouseScoped: boolean,
  store: BosbotSsoUserStore,
): Promise<LocalStokinUser | BosbotSsoRoleRejection | null> {
  if (!existing.isActive) return null;
  if (warehouseScoped && !existing.warehouseId) {
    return { status: BOSBOT_SSO_MISSING_WAREHOUSE };
  }
  if (effectiveStoredRole(existing) === roleKey && existing.role === enumRoleForKey(roleKey)) {
    return existing;
  }

  const updated = await store.updateRole(existing.id, roleKey);
  return {
    ...updated,
    name: existing.name,
    warehouseId: existing.warehouseId,
    allowedFeatures: existing.allowedFeatures,
  };
}

export async function resolveBosbotSsoUser(
  payload: BosbotSsoPayload,
  store: BosbotSsoUserStore,
): Promise<LocalStokinUser | BosbotSsoRoleRejection | null> {
  const email = payload.email.trim().toLowerCase();
  if (!email) return null;

  const roleKey = readStokinAppRole(payload);
  if (!roleKey) return { status: BOSBOT_SSO_INVALID_ROLE };

  const catalog = await store.findRole(roleKey);
  const legacy = isLegacyRoleKey(roleKey);
  if (catalog && (!catalog.active || !catalog.assignableFromHq)) {
    return { status: BOSBOT_SSO_INVALID_ROLE };
  }
  if (!legacy && !catalog) {
    return { status: BOSBOT_SSO_INVALID_ROLE };
  }
  const warehouseScoped = needsWarehouse(roleKey, catalog);

  const existing = await store.findByEmail(email);
  if (existing) return settleExisting(existing, roleKey, warehouseScoped, store);

  const hashedPassword = await hashUnstoredPassword();
  try {
    const created = await store.create({
      email,
      name: nameFromClaim(payload, email),
      role: enumRoleForKey(roleKey),
      roleKey,
      hashedPassword,
      allowedFeatures: [],
      createdById: null,
      isActive: true,
      warehouseId: null,
    });
    if (warehouseScoped) {
      return { status: BOSBOT_SSO_MISSING_WAREHOUSE };
    }
    return created;
  } catch (error) {
    if (!isEmailUniqueConflict(error)) throw error;
    const raced = await store.findByEmail(email);
    if (!raced) throw error;
    return settleExisting(raced, roleKey, warehouseScoped, store);
  }
}
