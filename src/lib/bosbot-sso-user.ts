import { randomBytes } from "node:crypto";
import { hash } from "bcryptjs";
import {
  BOSBOT_SSO_INVALID_ROLE,
  BOSBOT_SSO_MISSING_WAREHOUSE,
  readStokinAppRole,
  stokinRoleRequiresWarehouse,
  type BosbotSsoPayload,
  type StokinRole,
} from "./bosbot-sso";

const BCRYPT_ROUNDS = 10;

export type LocalStokinUser = {
  id: string;
  name: string;
  email: string;
  role: StokinRole;
  warehouseId: string | null;
  allowedFeatures: string[];
  isActive: boolean;
};

export type BosbotSsoUserCreate = {
  email: string;
  name: string;
  role: StokinRole;
  hashedPassword: string;
  allowedFeatures: string[];
  createdById: null;
  isActive: true;
  warehouseId: string | null;
};

export type BosbotSsoUserStore = {
  findByEmail(email: string): Promise<LocalStokinUser | null>;
  updateRole(id: string, role: StokinRole): Promise<LocalStokinUser>;
  create(input: BosbotSsoUserCreate): Promise<LocalStokinUser>;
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

function missingWarehouse(role: string, warehouseId: string | null): boolean {
  return stokinRoleRequiresWarehouse(role) && !warehouseId;
}

function settleExisting(
  existing: LocalStokinUser,
  role: StokinRole,
): LocalStokinUser | BosbotSsoRoleRejection | null {
  if (!existing.isActive) return null;
  const incomingNeedsWarehouse = missingWarehouse(role, existing.warehouseId);
  const storedNeedsWarehouse = missingWarehouse(existing.role, existing.warehouseId);
  if (incomingNeedsWarehouse || storedNeedsWarehouse) {
    return { status: BOSBOT_SSO_MISSING_WAREHOUSE };
  }
  return existing;
}

export async function resolveBosbotSsoUser(
  payload: BosbotSsoPayload,
  store: BosbotSsoUserStore,
): Promise<LocalStokinUser | BosbotSsoRoleRejection | null> {
  const email = payload.email.trim().toLowerCase();
  if (!email) return null;

  const role = readStokinAppRole(payload);
  if (!role) return { status: BOSBOT_SSO_INVALID_ROLE };

  const existing = await store.findByEmail(email);
  if (existing) return settleExisting(existing, role);

  if (stokinRoleRequiresWarehouse(role)) {
    return { status: BOSBOT_SSO_MISSING_WAREHOUSE };
  }

  const hashedPassword = await hashUnstoredPassword();
  try {
    return await store.create({
      email,
      name: nameFromClaim(payload, email),
      role,
      hashedPassword,
      allowedFeatures: [],
      createdById: null,
      isActive: true,
      warehouseId: null,
    });
  } catch (error) {
    if (!isEmailUniqueConflict(error)) throw error;
    const raced = await store.findByEmail(email);
    if (!raced) throw error;
    return settleExisting(raced, role);
  }
}
