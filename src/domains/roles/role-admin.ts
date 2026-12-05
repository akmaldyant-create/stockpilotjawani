import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERMISSION_KEYS, roleKeyFromLabel, validateRolePolicy, type RolePolicyInput } from "@/lib/permissions";

const VALID_PERMISSION_KEYS = new Set<string>(PERMISSION_KEYS);

export class RoleAdminError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type RoleRecord = {
  key: string;
  label: string;
  description: string;
  builtin: boolean;
  legacy: boolean;
  active: boolean;
  assignableFromHq: boolean;
  warehouseScoped: boolean;
  permissions: string[];
  memberCount: number;
};

const roleSelect = {
  key: true,
  label: true,
  description: true,
  builtin: true,
  legacy: true,
  active: true,
  assignableFromHq: true,
  warehouseScoped: true,
  permissions: { select: { permission: true }, orderBy: { permission: "asc" as const } },
} as const;

type RoleRow = Prisma.RoleDefinitionGetPayload<{ select: typeof roleSelect }>;

type Queryable = { $queryRaw: Prisma.TransactionClient["$queryRaw"] };

async function memberCounts(db: Queryable): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ key: string; count: number }[]>`
    SELECT COALESCE(NULLIF(BTRIM("roleKey"), ''), "role"::text) AS "key",
           COUNT(*)::int AS "count"
    FROM "User"
    GROUP BY 1
  `;
  return new Map(rows.map((row) => [row.key, Number(row.count)]));
}

function toRecord(row: RoleRow, counts: Map<string, number>): RoleRecord {
  return {
    key: row.key,
    label: row.label,
    description: row.description,
    builtin: row.builtin,
    legacy: row.legacy,
    active: row.active,
    assignableFromHq: row.assignableFromHq,
    warehouseScoped: row.warehouseScoped,
    permissions: row.permissions
      .map((item) => item.permission)
      .filter((permission) => VALID_PERMISSION_KEYS.has(permission)),
    memberCount: counts.get(row.key) ?? 0,
  };
}

function assertPolicy(issues: { message: string }[]) {
  if (issues.length > 0) throw new RoleAdminError(400, issues[0].message);
}

function uniquePermissions(permissions: readonly string[]): string[] {
  return [...new Set(permissions)].sort();
}

export async function listRoles(): Promise<RoleRecord[]> {
  const [rows, counts] = await Promise.all([
    prisma.roleDefinition.findMany({
      where: { NOT: { legacy: true, active: false } },
      orderBy: { key: "asc" },
      select: roleSelect,
    }),
    memberCounts(prisma),
  ]);
  return rows.map((row) => toRecord(row, counts));
}

export async function createRole(input: {
  label: string;
  description?: string;
  warehouseScoped?: boolean;
  assignableFromHq?: boolean;
  permissions?: string[];
}): Promise<RoleRecord> {
  const key = roleKeyFromLabel(input.label);
  const permissions = uniquePermissions(input.permissions ?? []);
  const existing = await prisma.roleDefinition.findMany({ select: { key: true } });
  const draft: RolePolicyInput = {
    key,
    permissions,
    assignableFromHq: input.assignableFromHq !== false,
    warehouseScoped: input.warehouseScoped === true,
    active: true,
    builtin: false,
  };
  assertPolicy(validateRolePolicy({
    action: "create",
    next: draft,
    existingKeys: existing.map((row) => row.key),
  }));
  try {
    const row = await prisma.roleDefinition.create({
      data: {
        key,
        label: input.label.trim(),
        description: input.description?.trim() ?? "",
        builtin: false,
        legacy: false,
        active: true,
        assignableFromHq: draft.assignableFromHq,
        warehouseScoped: draft.warehouseScoped,
        permissions: { create: permissions.map((permission) => ({ permission })) },
      },
      select: roleSelect,
    });
    return toRecord(row, await memberCounts(prisma));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new RoleAdminError(409, "Kunci peran sudah dipakai.");
    }
    throw error;
  }
}

export async function updateRole(key: string, patch: {
  label?: string;
  description?: string;
  warehouseScoped?: boolean;
  assignableFromHq?: boolean;
  active?: boolean;
  permissions?: string[];
}): Promise<RoleRecord> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.roleDefinition.findUnique({ where: { key }, select: roleSelect });
    if (!current) throw new RoleAdminError(404, "Peran tidak ditemukan");
    const permissions = patch.permissions
      ? uniquePermissions(patch.permissions)
      : current.permissions
          .map((item) => item.permission)
          .filter((permission) => VALID_PERMISSION_KEYS.has(permission));
    const next: RolePolicyInput = {
      key: current.key,
      permissions,
      assignableFromHq: patch.assignableFromHq ?? current.assignableFromHq,
      warehouseScoped: patch.warehouseScoped ?? current.warehouseScoped,
      active: patch.active ?? current.active,
      builtin: current.builtin,
    };
    assertPolicy(validateRolePolicy({ action: "update", next }));
    if (patch.permissions) {
      await tx.rolePermission.deleteMany({ where: { roleKey: key } });
      if (permissions.length > 0) {
        await tx.rolePermission.createMany({ data: permissions.map((permission) => ({ roleKey: key, permission })) });
      }
    }
    const row = await tx.roleDefinition.update({
      where: { key },
      data: {
        label: patch.label?.trim(),
        description: patch.description === undefined ? undefined : patch.description.trim(),
        assignableFromHq: patch.assignableFromHq,
        warehouseScoped: patch.warehouseScoped,
        active: patch.active,
      },
      select: roleSelect,
    });
    return toRecord(row, await memberCounts(tx));
  });
}

export async function deleteRole(key: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const current = await tx.roleDefinition.findUnique({ where: { key }, select: roleSelect });
    if (!current) throw new RoleAdminError(404, "Peran tidak ditemukan");
    assertPolicy(validateRolePolicy({
      action: "delete",
      next: {
        key: current.key,
        permissions: current.permissions.map((item) => item.permission),
        assignableFromHq: current.assignableFromHq,
        warehouseScoped: current.warehouseScoped,
        active: current.active,
        builtin: current.builtin,
      },
    }));
    const count = (await memberCounts(tx)).get(key) ?? 0;
    if (count > 0) throw new RoleAdminError(409, "Peran masih punya anggota");
    try {
      await tx.roleDefinition.delete({ where: { key } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2003" || error.code === "P2014")) {
        throw new RoleAdminError(409, "Peran masih punya anggota");
      }
      throw error;
    }
  });
}
