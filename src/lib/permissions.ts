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
