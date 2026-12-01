import { bosbotRolesBearerOk, sha256Hex } from "@/lib/bosbot-roles-token";

/** Baris katalog yang boleh keluar ke HQ. Tanpa izin, deskripsi, atau data user. */
export type BosbotCatalogRole = {
  key: string;
  label: string;
  builtin: boolean;
  legacy: boolean;
  active: boolean;
  assignableFromHq: boolean;
};

export type BosbotRolesResult = {
  status: number;
  headers: Record<string, string>;
  body: unknown;
};

const NO_STORE = { "cache-control": "no-store" };

function publicRole(role: BosbotCatalogRole): BosbotCatalogRole {
  return {
    key: role.key,
    label: role.label,
    builtin: role.builtin,
    legacy: role.legacy,
    active: role.active,
    assignableFromHq: role.assignableFromHq,
  };
}

/**
 * Kontrak B.0.2. HQ yang menyaring `active && assignableFromHq`.
 * Stokin mengembalikan semua baris RoleDefinition, urut `key`.
 */
export async function handleBosbotRolesRequest(input: {
  method: string;
  authorization: string | null | undefined;
  secret: string | null | undefined;
  loadRoles?: () => Promise<BosbotCatalogRole[]>;
  now?: Date;
}): Promise<BosbotRolesResult> {
  if (input.method.toUpperCase() !== "GET") {
    return {
      status: 405,
      headers: { ...NO_STORE, allow: "GET" },
      body: { error: "method_not_allowed" },
    };
  }
  if (!(await bosbotRolesBearerOk(input.authorization, input.secret))) {
    return { status: 401, headers: { ...NO_STORE }, body: { error: "unauthorized" } };
  }
  const loaded = await input.loadRoles?.() ?? [];
  const roles = loaded
    .map(publicRole)
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  return {
    status: 200,
    headers: { ...NO_STORE },
    body: {
      app: "stokin",
      version: await sha256Hex(JSON.stringify(roles)),
      generatedAt: (input.now ?? new Date()).toISOString(),
      roles,
    },
  };
}
