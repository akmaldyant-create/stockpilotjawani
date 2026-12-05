import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ROLE_DEFAULT_FEATURES } from "./features";
import { enumRoleForKey } from "./roles";
import {
  LEGACY_ROLE_KEYS,
  LEGACY_ROLE_PERMISSIONS,
  PERMISSION_KEYS,
  can,
  effectiveRoleKey,
  legacyGrant,
  pageFeatureKeys,
  resolveRoleGrant,
  type LegacyRoleKey,
} from "./permissions";

const EXPECTED_COUNTS: Record<LegacyRoleKey, number> = {
  OWNER: 41,
  OPS_ADMIN: 30,
  WAREHOUSE_STAFF: 13,
  PACKER: 2,
  INPUT_STAFF: 3,
  HEAD_ADVERTISER: 8,
  FINANCE: 11,
  STOCK_VIEWER: 1,
};

test("peran efektif memakai roleKey, lalu role", () => {
  assert.equal(effectiveRoleKey("OPS_ADMIN", "OWNER"), "OPS_ADMIN");
  assert.equal(effectiveRoleKey(null, "FINANCE"), "FINANCE");
  assert.equal(effectiveRoleKey("  ", "PACKER"), "PACKER");
  assert.equal(effectiveRoleKey(" CS ", "STOCK_VIEWER"), "CS");
  assert.equal(effectiveRoleKey(null, null), "");
});

test("key di luar enum menulis bayangan STOCK_VIEWER", () => {
  assert.equal(enumRoleForKey("OPS_ADMIN"), "OPS_ADMIN");
  assert.equal(enumRoleForKey("INVENTORY_CONTROL"), "STOCK_VIEWER");
  assert.equal(enumRoleForKey("CS"), "STOCK_VIEWER");
  assert.equal(enumRoleForKey("GUDANG_LUAR"), "STOCK_VIEWER");
  assert.equal(enumRoleForKey("ADMIN_RETUR"), "STOCK_VIEWER");
});

test("baris peran hilang atau nonaktif: peran lama tetap punya matriks, peran lain kosong", () => {
  const owner = resolveRoleGrant({ role: "OWNER", roleKey: null, definition: null });
  assert.equal(owner.roleActive, true);
  assert.equal(can(owner, "cost.view"), true);
  assert.equal(can(owner, "users.manage"), true);
  assert.deepEqual([...owner.permissions], [...LEGACY_ROLE_PERMISSIONS.OWNER]);

  const inactiveOwner = resolveRoleGrant({
    role: "OWNER",
    roleKey: null,
    definition: { active: false, warehouseScoped: true, permissions: [] },
  });
  assert.equal(can(inactiveOwner, "po.approve"), true);
  assert.equal(inactiveOwner.warehouseScoped, false);

  const custom = resolveRoleGrant({
    role: "STOCK_VIEWER",
    roleKey: "ADMIN_RETUR",
    definition: null,
  });
  assert.equal(custom.roleActive, false);
  assert.deepEqual([...custom.permissions], []);
  assert.equal(can(custom, "catalog.view"), false);

  const inactiveCustom = resolveRoleGrant({
    role: "STOCK_VIEWER",
    roleKey: "CS",
    definition: { active: false, warehouseScoped: false, permissions: ["catalog.view"] },
  });
  assert.equal(can(inactiveCustom, "catalog.view"), false);

  const activeCustom = resolveRoleGrant({
    role: "STOCK_VIEWER",
    roleKey: "CS",
    definition: {
      active: true,
      warehouseScoped: false,
      permissions: ["page.dashboard", "catalog.view"],
    },
  });
  assert.equal(can(activeCustom, "catalog.view"), true);
  assert.equal(can(activeCustom, "cost.view"), false);
  assert.deepEqual(pageFeatureKeys(activeCustom.permissions), ["dashboard"]);
});

test("matriks statis 8 peran lama sama dengan seed migrasi", () => {
  assert.equal(PERMISSION_KEYS.length, 41);
  assert.equal(LEGACY_ROLE_KEYS.length, 8);
  for (const role of LEGACY_ROLE_KEYS) {
    assert.equal(LEGACY_ROLE_PERMISSIONS[role].length, EXPECTED_COUNTS[role], role);
  }

  const sql = readFileSync(
    "prisma/migrations/20261130203000_rbac_role_catalog/migration.sql",
    "utf8",
  );
  const removeAuditSql = readFileSync(
    "prisma/migrations/20261206023000_remove_audit_page_permission/migration.sql",
    "utf8",
  );
  assert.match(removeAuditSql, /DELETE FROM "RolePermission"\s+WHERE "permission" = 'page\.audit';/);

  const removedPermissions = new Set<string>();
  for (const match of removeAuditSql.matchAll(/WHERE\s+"permission"\s*=\s*'([^']+)'/g)) {
    removedPermissions.add(match[1]!);
  }
  assert.equal(removedPermissions.has("page.audit"), true);

  const fromSql = new Map<string, Set<string>>();
  for (const match of sql.matchAll(/\('([A-Z][A-Z0-9_]*)', '([^']+)'\)/g)) {
    const role = match[1]!;
    const permission = match[2]!;
    if (removedPermissions.has(permission)) continue;
    const bucket = fromSql.get(role) ?? new Set<string>();
    bucket.add(permission);
    fromSql.set(role, bucket);
  }
  for (const role of LEGACY_ROLE_KEYS) {
    assert.deepEqual(
      [...LEGACY_ROLE_PERMISSIONS[role]].sort(),
      [...(fromSql.get(role) ?? [])].sort(),
      role,
    );
    assert.deepEqual(
      pageFeatureKeys(LEGACY_ROLE_PERMISSIONS[role]).sort(),
      [...ROLE_DEFAULT_FEATURES[role]].sort(),
      `${role} pages`,
    );
  }
  assert.equal(fromSql.get("OWNER")?.has("stock.mutate"), true);
  assert.equal(fromSql.get("WAREHOUSE_STAFF")?.has("stock.mutate"), false);
  assert.equal(fromSql.get("OWNER")?.has("opname.correct"), true);
  assert.equal(fromSql.get("WAREHOUSE_STAFF")?.has("opname.correct"), false);
  assert.equal(fromSql.get("OWNER")?.has("reorder.manage"), true);
  assert.equal(fromSql.get("OPS_ADMIN")?.has("reorder.manage"), false);
});

test("grant kosong tidak memberi izin, grant lama memberi izin seed", () => {
  assert.equal(can(null, "cost.view"), false);
  assert.equal(can("PACKER", "packing.scan"), true);
  assert.equal(can("PACKER", "catalog.view"), false);
  assert.equal(can(legacyGrant("FINANCE"), "po.pay"), true);
  assert.equal(can(legacyGrant("FINANCE"), "po.create"), false);
});
