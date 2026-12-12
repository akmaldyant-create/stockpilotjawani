import {
  can,
  effectiveRoleKey,
  resolveRoleGrant,
  type RoleDefinitionSnapshot,
} from "@/lib/permissions";

export type PackerUserRow = {
  id: string;
  name: string;
  role: string;
  roleKey: string | null;
  warehouseId: string | null;
  isActive: boolean;
};

export type PackerRoleDefinitionRow = {
  key: string;
  active: boolean;
  warehouseScoped: boolean;
  permissions: readonly string[];
};

export type EligiblePackerUser = {
  id: string;
  name: string;
  warehouseId: string | null;
  warehouseScoped: boolean;
};

export type PackerOption = {
  id: string;
  name: string;
  warehouseId: string | null;
};

/**
 * Filter active Stokin/Bosbot accounts that hold `packing.scan` permission.
 * Inactive role definitions fall back cleanly inside `resolveRoleGrant`.
 */
export function buildEligiblePackerUsers(
  users: readonly PackerUserRow[],
  roleDefinitions: readonly PackerRoleDefinitionRow[],
): EligiblePackerUser[] {
  const roleMap = new Map<string, NonNullable<RoleDefinitionSnapshot>>(
    roleDefinitions.map((def) => [
      def.key,
      {
        active: def.active,
        warehouseScoped: def.warehouseScoped,
        permissions: def.permissions,
      },
    ]),
  );

  const eligible: EligiblePackerUser[] = [];
  for (const user of users) {
    if (!user.isActive) continue;
    const cleanName = user.name.trim();
    if (!cleanName) continue;

    const key = effectiveRoleKey(user.roleKey, user.role);
    const grant = resolveRoleGrant({
      role: user.role,
      roleKey: user.roleKey,
      warehouseId: user.warehouseId,
      definition: roleMap.get(key) ?? null,
    });

    if (!can(grant, "packing.scan")) continue;

    eligible.push({
      id: user.id,
      name: cleanName,
      warehouseId: user.warehouseId,
      warehouseScoped: grant.warehouseScoped,
    });
  }

  return eligible;
}

/**
 * Filter eligible packer accounts by selected warehouse and deduplicate by name.
 */
export function selectPackerOptions(input: {
  eligibleUsers: readonly EligiblePackerUser[];
  warehouseId: string | null;
  defaultOpsWarehouseId: string | null;
  scannedNamesInWarehouse?: readonly string[];
}): PackerOption[] {
  const { eligibleUsers, warehouseId, defaultOpsWarehouseId, scannedNamesInWarehouse } = input;
  const scannedSet = new Set(
    (scannedNamesInWarehouse ?? [])
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );

  const filtered = eligibleUsers.filter((user) => {
    if (warehouseId === null) return true;
    if (user.warehouseScoped) {
      return user.warehouseId === warehouseId;
    }
    return (
      warehouseId === defaultOpsWarehouseId ||
      user.warehouseId === warehouseId ||
      scannedSet.has(user.name.toLowerCase())
    );
  });

  const sorted = [...filtered].sort((a, b) =>
    a.name.localeCompare(b.name, "id", { sensitivity: "base" }),
  );

  const seenNames = new Set<string>();
  const result: PackerOption[] = [];
  for (const user of sorted) {
    const key = user.name.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    result.push({
      id: user.id,
      name: user.name,
      warehouseId: user.warehouseId,
    });
  }

  return result;
}
