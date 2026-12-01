/**
 * Mesin izin Stokin (RBAC Fase 1b).
 *
 * Predikat membaca daftar izin, bukan nama peran. Untuk 8 peran lama, daftar ini
 * sama dengan seed `20261130203000_rbac_role_catalog`. Kalau baris RoleDefinition
 * tidak ada atau nonaktif, peran lama memakai matriks statis di file ini supaya
 * perilaku tidak bergantung pada tabel. Peran lain tanpa baris aktif tidak punya izin.
 *
 * Override `allowedFeatures` tidak dihitung di sini. Itu tetap di `features.ts`
 * dan hanya berlaku untuk 8 key lama.
 */

export const PERMISSION_KEYS = [
  "page.dashboard",
  "page.packing-scan",
  "page.input-mengantar",
  "page.upload",
  "page.inventory",
  "page.products",
  "page.mutasi",
  "page.stock-opname",
  "page.stock-transfer",
  "page.sales",
  "page.pembelian",
  "page.approval",
  "page.mapping",
  "page.scalev-stores",
  "page.import",
  "page.panduan",
  "page.audit",
  "page.user-management",
  "cost.view",
  "po.create",
  "po.approve",
  "po.pay",
  "po.receive",
  "po.attach_invoice",
  "po.attach_proof",
  "po.delete",
  "packing.scan",
  "transfer.manage",
  "transfer.delete",
  "opname.manage",
  "opname.correct",
  "stock.adjust",
  "stock.mutate",
  "mengantar.input",
  "master.manage",
  "catalog.view",
  "movements.view",
  "warehouse.all",
  "reorder.manage",
  "users.manage",
  "roles.manage",
  "data.reset",
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

const PAGE_KEYS = [
  "page.dashboard",
  "page.packing-scan",
  "page.input-mengantar",
  "page.upload",
  "page.inventory",
  "page.products",
  "page.mutasi",
  "page.stock-opname",
  "page.stock-transfer",
  "page.sales",
  "page.pembelian",
  "page.approval",
  "page.mapping",
  "page.scalev-stores",
  "page.import",
  "page.panduan",
  "page.audit",
  "page.user-management",
] as const satisfies readonly PermissionKey[];

const COST_AND_PO = [
  "cost.view",
  "po.create",
  "po.approve",
  "po.pay",
  "po.receive",
  "po.attach_invoice",
  "po.attach_proof",
  "po.delete",
] as const satisfies readonly PermissionKey[];

const WAREHOUSE_ACTIONS = [
  "packing.scan",
  "transfer.manage",
  "transfer.delete",
  "opname.manage",
  "opname.correct",
  "stock.adjust",
  "stock.mutate",
  "mengantar.input",
  "master.manage",
  "catalog.view",
  "movements.view",
  "warehouse.all",
  "reorder.manage",
  "users.manage",
  "roles.manage",
  "data.reset",
] as const satisfies readonly PermissionKey[];

/** 42 izin OWNER. Urutan sama dengan seed. */
const OWNER_PERMISSIONS: readonly PermissionKey[] = [
  ...PAGE_KEYS,
  ...COST_AND_PO,
  ...WAREHOUSE_ACTIONS,
];

/**
 * Matriks statis 8 peran lama. Key objek tidak dikutip supaya tetap identik
 * dengan seed tanpa menambah literal peran di luar `roles.ts`.
 */
export const LEGACY_ROLE_PERMISSIONS = {
  OWNER: OWNER_PERMISSIONS,
  OPS_ADMIN: [
    "page.dashboard",
    "page.packing-scan",
    "page.input-mengantar",
    "page.upload",
    "page.inventory",
    "page.products",
    "page.mutasi",
    "page.stock-opname",
    "page.stock-transfer",
    "page.sales",
    "page.pembelian",
    "page.mapping",
    "page.scalev-stores",
    "page.import",
    "page.panduan",
    "page.audit",
    "cost.view",
    "po.create",
    "po.receive",
    "po.attach_invoice",
    "packing.scan",
    "transfer.manage",
    "opname.manage",
    "opname.correct",
    "stock.adjust",
    "stock.mutate",
    "mengantar.input",
    "master.manage",
    "catalog.view",
    "movements.view",
    "warehouse.all",
  ],
  WAREHOUSE_STAFF: [
    "page.packing-scan",
    "page.inventory",
    "page.mutasi",
    "page.stock-opname",
    "page.stock-transfer",
    "page.pembelian",
    "po.receive",
    "packing.scan",
    "transfer.manage",
    "opname.manage",
    "stock.adjust",
    "catalog.view",
    "movements.view",
  ],
  PACKER: ["page.packing-scan", "packing.scan"],
  INPUT_STAFF: ["page.input-mengantar", "page.inventory", "mengantar.input"],
  HEAD_ADVERTISER: [
    "page.approval",
    "page.dashboard",
    "page.inventory",
    "page.sales",
    "cost.view",
    "po.approve",
    "catalog.view",
    "movements.view",
  ],
  FINANCE: [
    "page.pembelian",
    "page.dashboard",
    "page.inventory",
    "page.mutasi",
    "page.sales",
    "cost.view",
    "po.pay",
    "po.attach_invoice",
    "po.attach_proof",
    "catalog.view",
    "movements.view",
  ],
  STOCK_VIEWER: ["page.inventory"],
} as const satisfies Record<string, readonly PermissionKey[]>;

export type LegacyRoleKey = keyof typeof LEGACY_ROLE_PERMISSIONS;

export const LEGACY_ROLE_KEYS = Object.keys(LEGACY_ROLE_PERMISSIONS) as LegacyRoleKey[];

/** Sama dengan seed: hanya Staff Gudang dan Staff Packing terikat satu gudang. */
export const LEGACY_WAREHOUSE_SCOPED: Record<LegacyRoleKey, boolean> = {
  OWNER: false,
  OPS_ADMIN: false,
  WAREHOUSE_STAFF: true,
  PACKER: true,
  INPUT_STAFF: false,
  HEAD_ADVERTISER: false,
  FINANCE: false,
  STOCK_VIEWER: false,
};

export type PermissionSubject = {
  roleKey: string;
  permissions: readonly string[];
  warehouseScoped: boolean;
  warehouseId: string | null;
  /** true bila subjek punya grant yang boleh dipakai (termasuk fallback peran lama). */
  roleActive: boolean;
};

export type RoleDefinitionSnapshot = {
  active: boolean;
  warehouseScoped: boolean;
  permissions: readonly string[];
} | null;

/** Objek sesi, string peran, atau subjek yang sudah dihitung. */
export type RoleLike =
  | PermissionSubject
  | string
  | null
  | undefined
  | {
      role?: string | null;
      roleKey?: string | null;
      permissions?: readonly string[] | null;
      warehouseScoped?: boolean | null;
      warehouseId?: string | null;
      roleActive?: boolean | null;
    };

export function isLegacyRoleKey(key: string | null | undefined): key is LegacyRoleKey {
  return !!key && Object.prototype.hasOwnProperty.call(LEGACY_ROLE_PERMISSIONS, key);
}

/** Peran efektif = roleKey kalau terisi, selain itu kolom enum `role`. */
export function effectiveRoleKey(
  roleKey: string | null | undefined,
  role: string | null | undefined,
): string {
  const key = roleKey?.trim();
  if (key) return key;
  return role?.trim() ?? "";
}

export function legacyGrant(roleKey: LegacyRoleKey, warehouseId: string | null = null): PermissionSubject {
  return {
    roleKey,
    permissions: LEGACY_ROLE_PERMISSIONS[roleKey],
    warehouseScoped: LEGACY_WAREHOUSE_SCOPED[roleKey],
    warehouseId,
    roleActive: true,
  };
}

export function emptyGrant(roleKey: string, warehouseId: string | null = null): PermissionSubject {
  return {
    roleKey,
    permissions: [],
    warehouseScoped: false,
    warehouseId,
    roleActive: false,
  };
}

/**
 * Grant dari database. Baris hilang atau nonaktif: 8 peran lama kembali ke
 * matriks statis; peran lain tidak mendapat izin.
 */
export function resolveRoleGrant(input: {
  role: string | null | undefined;
  roleKey: string | null | undefined;
  definition: RoleDefinitionSnapshot;
  warehouseId?: string | null;
}): PermissionSubject {
  const roleKey = effectiveRoleKey(input.roleKey, input.role);
  const warehouseId = input.warehouseId ?? null;
  const definition = input.definition;
  if (definition?.active) {
    return {
      roleKey,
      permissions: definition.permissions,
      warehouseScoped: definition.warehouseScoped,
      warehouseId,
      roleActive: true,
    };
  }
  if (isLegacyRoleKey(roleKey)) return legacyGrant(roleKey, warehouseId);
  return emptyGrant(roleKey, warehouseId);
}

export function toSubject(input: RoleLike): PermissionSubject | null {
  if (input == null) return null;
  if (typeof input === "string") {
    const roleKey = input.trim();
    if (!roleKey) return null;
    return isLegacyRoleKey(roleKey) ? legacyGrant(roleKey) : emptyGrant(roleKey);
  }
  const roleKey = effectiveRoleKey(
    "roleKey" in input ? input.roleKey : undefined,
    "role" in input ? input.role : undefined,
  );
  if (!roleKey) return null;
  const warehouseId = "warehouseId" in input ? (input.warehouseId ?? null) : null;
  const permissions = "permissions" in input ? input.permissions : undefined;
  const inactive = "roleActive" in input && input.roleActive === false;
  if (!Array.isArray(permissions) || inactive) {
    if (isLegacyRoleKey(roleKey)) return legacyGrant(roleKey, warehouseId);
    return emptyGrant(roleKey, warehouseId);
  }
  const scopedFlag = "warehouseScoped" in input ? input.warehouseScoped : undefined;
  return {
    roleKey,
    permissions,
    warehouseScoped: typeof scopedFlag === "boolean"
      ? scopedFlag
      : (isLegacyRoleKey(roleKey) ? LEGACY_WAREHOUSE_SCOPED[roleKey] : false),
    warehouseId,
    roleActive: true,
  };
}

export function can(input: RoleLike, permission: string): boolean {
  const subject = toSubject(input);
  if (!subject?.roleActive) return false;
  return subject.permissions.includes(permission);
}

export function pageFeatureKeys(permissions: readonly string[]): string[] {
  const keys: string[] = [];
  for (const permission of permissions) {
    if (!permission.startsWith("page.")) continue;
    keys.push(permission.slice("page.".length));
  }
  return keys;
}

/** Kunci peran: huruf besar, 2–32 karakter. Sama dengan CHECK di katalog. */
export const ROLE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,31}$/;

/** 11 peran bawaan. Custom tidak boleh memakai kunci ini walau barisnya hilang. */
export const BUILTIN_ROLE_KEYS = [
  "OWNER", "INVENTORY_CONTROL", "HEAD_ADVERTISER", "FINANCE", "OPS_ADMIN", "CS", "GUDANG_LUAR",
  "WAREHOUSE_STAFF", "PACKER", "INPUT_STAFF", "STOCK_VIEWER",
] as const;

/** Aksi gudang. Peran custom wajib warehouseScoped atau warehouse.all. */
export const WAREHOUSE_ACTION_PERMISSIONS = [
  "packing.scan", "opname.manage", "opname.correct", "stock.adjust", "stock.mutate", "transfer.manage", "po.receive",
] as const;

const OWNER_ONLY_PERMISSIONS = ["users.manage", "roles.manage", "data.reset", "po.delete", "transfer.delete"] as const;

export function isRoleKeyFormat(key: string): boolean {
  return ROLE_KEY_PATTERN.test(key);
}

/** Pratinjau kunci dari label. Kosong bila hasilnya tidak lolos format. */
export function roleKeyFromLabel(label: string): string {
  let key = label.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!/^[A-Z]/.test(key)) key = key ? `R_${key}` : "";
  key = key.slice(0, 32).replace(/_+$/g, "");
  return isRoleKeyFormat(key) ? key : "";
}

export type RolePolicyInput = {
  key: string;
  permissions: readonly string[];
  assignableFromHq: boolean;
  warehouseScoped: boolean;
  active: boolean;
  builtin: boolean;
};

export type RolePolicyIssue = { code: string; message: string };

const POLICY_MESSAGE: Record<string, string> = {
  invalid_key: "Kunci peran harus diawali huruf besar dan berisi 2–32 huruf, angka, atau garis bawah.",
  reserved_key: "Kunci ini milik peran bawaan.",
  duplicate_key: "Kunci peran sudah dipakai.",
  invalid_permission: "Ada izin yang tidak dikenal.",
  owner_only_permission: "Izin ini hanya boleh di peran Admin.",
  owner_lock: "Peran Admin tidak boleh kehilangan kelola peran atau kelola pengguna.",
  sod_approve_pay: "Peran selain Admin tidak boleh memegang setujui dan bayar sekaligus.",
  sod_create_approve: "Peran selain Admin tidak boleh memegang buat PO dan setujui sekaligus.",
  external_forbidden: "Peran yang tidak di-assign dari HQ tidak boleh memegang HPP, semua gudang, PO, atau kelola akses.",
  builtin_inactive: "Peran bawaan tidak bisa dinonaktifkan.",
  builtin_delete: "Peran bawaan tidak bisa dihapus.",
  warehouse_scope: "Aksi gudang wajib terikat satu gudang atau memegang akses semua gudang.",
};

function policyIssue(code: string): RolePolicyIssue {
  return { code, message: POLICY_MESSAGE[code] ?? code };
}

/** Kunci server saat simpan peran. Label dan deskripsi tidak dicek di sini. */
export function validateRolePolicy(input: {
  action: "create" | "update" | "delete";
  next: RolePolicyInput;
  existingKeys?: readonly string[];
}): RolePolicyIssue[] {
  const { next, action } = input;
  if (action === "delete") return next.builtin ? [policyIssue("builtin_delete")] : [];

  const issues: RolePolicyIssue[] = [];
  const push = (code: string) => issues.push(policyIssue(code));
  if (!isRoleKeyFormat(next.key)) push("invalid_key");
  if (action === "create") {
    if ((BUILTIN_ROLE_KEYS as readonly string[]).includes(next.key)) push("reserved_key");
    else if (input.existingKeys?.includes(next.key)) push("duplicate_key");
  }

  const permissions = next.permissions;
  if (permissions.some((item) => !(PERMISSION_KEYS as readonly string[]).includes(item))) push("invalid_permission");
  const held = new Set(permissions);
  if (next.key === "OWNER") {
    if (!held.has("roles.manage") || !held.has("users.manage")) push("owner_lock");
  } else {
    if (OWNER_ONLY_PERMISSIONS.some((item) => held.has(item))) push("owner_only_permission");
    if (held.has("po.approve") && held.has("po.pay")) push("sod_approve_pay");
    if (held.has("po.create") && held.has("po.approve")) push("sod_create_approve");
  }
  if (!next.assignableFromHq && permissions.some((item) => item === "cost.view" || item === "warehouse.all" || item.startsWith("po.") || item === "users.manage" || item === "roles.manage")) {
    push("external_forbidden");
  }
  if (next.builtin && next.active === false) push("builtin_inactive");
  if (!next.builtin && !next.warehouseScoped && !held.has("warehouse.all")) {
    if (WAREHOUSE_ACTION_PERMISSIONS.some((item) => held.has(item))) push("warehouse_scope");
  }
  return issues;
}
