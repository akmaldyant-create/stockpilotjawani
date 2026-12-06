export interface TokenUserRow {
  email: string;
  name: string;
  role: string;
  roleKey: string | null;
  warehouseId: string | null;
  allowedFeatures: string[];
  isActive: boolean;
  definitionActive: boolean | null;
  definitionWarehouseScoped: boolean | null;
  definitionLabel: string | null;
  permissions: string[] | null;
}

export interface TokenUserSnapshot {
  email: string;
  name: string;
  role: string;
  roleKey: string | null;
  warehouseId: string | null;
  allowedFeatures: string[];
  isActive: boolean;
  definition: {
    active: boolean;
    warehouseScoped: boolean;
    permissions: string[];
  } | null;
  roleLabel: string | null;
}

export const LOAD_USER_FOR_TOKEN_SQL = `
  SELECT
    u."email",
    u."name",
    u."role"::text AS "role",
    u."roleKey",
    u."warehouseId",
    u."allowedFeatures",
    u."isActive",
    rd."active" AS "definitionActive",
    rd."warehouseScoped" AS "definitionWarehouseScoped",
    rd."label" AS "definitionLabel",
    COALESCE(
      ARRAY_AGG(rp."permission") FILTER (WHERE rp."permission" IS NOT NULL),
      ARRAY[]::text[]
    ) AS "permissions"
  FROM "User" u
  LEFT JOIN "RoleDefinition" rd
    ON rd."key" = COALESCE(NULLIF(BTRIM(u."roleKey"), ''), u."role"::text)
  LEFT JOIN "RolePermission" rp
    ON rp."roleKey" = rd."key"
  WHERE u."id" = $1
  GROUP BY u."id", rd."key", rd."active", rd."warehouseScoped", rd."label"
`;

export function mapTokenUserRow(row: TokenUserRow | undefined): TokenUserSnapshot | null {
  if (!row) return null;
  const permissions = Array.isArray(row.permissions) ? row.permissions : [];
  return {
    email: row.email,
    name: row.name,
    role: row.role,
    roleKey: row.roleKey,
    warehouseId: row.warehouseId,
    allowedFeatures: row.allowedFeatures ?? [],
    isActive: row.isActive,
    definition: row.definitionActive === null
      ? null
      : {
          active: row.definitionActive,
          warehouseScoped: row.definitionWarehouseScoped === true,
          permissions,
        },
    roleLabel: row.definitionLabel?.trim() || null,
  };
}

export const USER_TOKEN_CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;

type CacheEntry = {
  value: TokenUserSnapshot | null;
  expiresAt: number;
};

const tokenUserCache = new Map<string, CacheEntry>();

export function getCachedTokenUser(
  id: string,
  now: number = Date.now(),
): { hit: true; value: TokenUserSnapshot | null } | { hit: false } {
  const entry = tokenUserCache.get(id);
  if (!entry) return { hit: false };
  if (entry.expiresAt <= now) {
    tokenUserCache.delete(id);
    return { hit: false };
  }
  return { hit: true, value: entry.value };
}

export function setCachedTokenUser(
  id: string,
  value: TokenUserSnapshot | null,
  ttlMs: number = USER_TOKEN_CACHE_TTL_MS,
  now: number = Date.now(),
): void {
  if (!id || ttlMs <= 0) return;
  if (!tokenUserCache.has(id) && tokenUserCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = tokenUserCache.keys().next().value;
    if (oldestKey !== undefined) tokenUserCache.delete(oldestKey);
  }
  tokenUserCache.set(id, { value, expiresAt: now + ttlMs });
}

export function invalidateTokenUserCache(id?: string): void {
  if (id) {
    tokenUserCache.delete(id);
    return;
  }
  tokenUserCache.clear();
}
