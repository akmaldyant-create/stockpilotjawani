import { isLegacyRoleKey } from "@/lib/permissions";
import {
  enumRoleForKey,
  isEffectiveOwner,
  isWarehouseScopedRole,
  OWNER_ROLE_KEY,
  userFeatureMode,
} from "@/lib/roles";

export type StoredUserRole = {
  role: string;
  roleKey: string | null;
  isActive: boolean;
  warehouseId: string | null;
};

export type UserUpdateFields = {
  name?: string;
  email?: string;
  role?: string;
  warehouseId?: string | null;
  allowedFeatures?: string[];
  isActive?: boolean;
};

/**
 * Field peran pada simpan form user.
 * `role` ikut terkirim untuk user baru dan saat dropdown berbeda dari kolom enum.
 * `role` tidak dikirim hanya saat user custom dan dropdown masih menampilkan bayangan enum.
 * `allowedFeatures` dihitung dari peran yang akan tersimpan.
 */
export function userFormSaveFields(input: {
  editing: { role: string; roleKey?: string | null } | null;
  role: string;
  features: readonly string[];
}): { role?: string; allowedFeatures: string[] } {
  const editing = input.editing;
  const storedKey = editing ? (editing.roleKey?.trim() || editing.role) : "";
  const sendRole = !editing || input.role !== storedKey;
  const savedRole = sendRole ? input.role : storedKey;
  const allowedFeatures = userFeatureMode(savedRole) === "editable" ? [...input.features] : [];
  return sendRole ? { role: input.role, allowedFeatures } : { allowedFeatures };
}

/** Peran efektif tersimpan: roleKey kalau terisi, selain itu kolom enum. */
export function storedRoleKey(user: { role: string; roleKey?: string | null }): string {
  const key = user.roleKey?.trim();
  return key || user.role;
}

/**
 * Perubahan user.
 * Edit tanpa ganti peran tidak menimpa roleKey custom dan tidak mengosongkan gudang
 * hanya karena kolom enum adalah bayangan STOCK_VIEWER.
 */
export type RoleAssignmentCatalog = {
  key: string;
  active: boolean;
  warehouseScoped: boolean;
} | null;

export function planUserUpdate(
  target: StoredUserRole,
  patch: UserUpdateFields,
  catalog?: RoleAssignmentCatalog,
): {
  nextKey: string;
  willLoseOwner: boolean;
  missingWarehouse: boolean;
  invalidRole: boolean;
  data: {
    name?: string;
    email?: string;
    role?: ReturnType<typeof enumRoleForKey>;
    roleKey?: string;
    warehouseId?: string | null;
    allowedFeatures?: string[];
    isActive?: boolean;
  };
} {
  const currentKey = storedRoleKey(target);
  const roleChange = patch.role !== undefined && patch.role !== currentKey;
  const nextKey = roleChange ? patch.role! : currentKey;
  const nextActive = patch.isActive ?? target.isActive;
  const data: ReturnType<typeof planUserUpdate>["data"] = {};
  let invalidRole = false;

  if (patch.name !== undefined) data.name = patch.name;
  if (patch.email !== undefined) data.email = patch.email;
  if (patch.isActive !== undefined) data.isActive = patch.isActive;
  if (roleChange && patch.role) {
    if (catalog !== undefined && (!catalog || !catalog.active || catalog.key !== patch.role)) invalidRole = true;
    data.role = enumRoleForKey(patch.role);
    data.roleKey = patch.role;
  }

  const legacyNext = isLegacyRoleKey(nextKey);
  const catalogMatches = Boolean(catalog?.active && catalog.key === nextKey);
  const scoped = catalogMatches ? catalog!.warehouseScoped : legacyNext && isWarehouseScopedRole(nextKey);
  const scopeKnown = catalogMatches || legacyNext;
  if (roleChange && scopeKnown && !scoped) {
    data.warehouseId = null;
  } else if (!roleChange && legacyNext && !isWarehouseScopedRole(nextKey)) {
    data.warehouseId = null;
  } else if (patch.warehouseId !== undefined) {
    data.warehouseId = patch.warehouseId;
  }

  if (legacyNext && userFeatureMode(nextKey) !== "editable") {
    data.allowedFeatures = [];
  } else if (legacyNext && patch.allowedFeatures !== undefined) {
    data.allowedFeatures = patch.allowedFeatures;
  } else if (!legacyNext && roleChange) {
    data.allowedFeatures = [];
  }

  const nextWarehouse = data.warehouseId !== undefined ? data.warehouseId : target.warehouseId;
  return {
    nextKey,
    willLoseOwner: isEffectiveOwner(target.roleKey, target.role) && target.isActive && (
      nextActive === false || nextKey !== OWNER_ROLE_KEY
    ),
    missingWarehouse: scoped && !nextWarehouse,
    invalidRole,
    data,
  };
}
