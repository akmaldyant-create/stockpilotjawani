import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_ROLE_KEYS,
  LEGACY_ROLE_PERMISSIONS,
  PERMISSION_KEYS,
  WAREHOUSE_ACTION_PERMISSIONS,
  roleKeyFromLabel,
  validateRolePolicy,
  type RolePolicyInput,
} from "./permissions";

function role(partial: Partial<RolePolicyInput> & Pick<RolePolicyInput, "key" | "permissions">): RolePolicyInput {
  return {
    assignableFromHq: true,
    warehouseScoped: false,
    active: true,
    builtin: false,
    ...partial,
  };
}

const SEEDED: RolePolicyInput[] = [
  role({ key: "OWNER", permissions: PERMISSION_KEYS, builtin: true }),
  role({
    key: "INVENTORY_CONTROL",
    builtin: true,
    permissions: ["page.dashboard", "page.inventory", "page.products", "page.mutasi", "page.pembelian", "page.panduan", "cost.view", "po.create", "po.attach_invoice", "master.manage", "catalog.view", "movements.view", "warehouse.all"],
  }),
  role({ key: "HEAD_ADVERTISER", permissions: LEGACY_ROLE_PERMISSIONS.HEAD_ADVERTISER, builtin: true }),
  role({ key: "FINANCE", permissions: LEGACY_ROLE_PERMISSIONS.FINANCE, builtin: true }),
  role({ key: "OPS_ADMIN", permissions: LEGACY_ROLE_PERMISSIONS.OPS_ADMIN, builtin: true }),
  role({ key: "CS", builtin: true, permissions: ["page.dashboard", "page.inventory", "page.sales", "page.panduan", "catalog.view"] }),
  role({
    key: "GUDANG_LUAR",
    builtin: true,
    assignableFromHq: false,
    warehouseScoped: true,
    permissions: ["page.packing-scan", "page.stock-opname", "packing.scan", "opname.manage"],
  }),
  role({ key: "WAREHOUSE_STAFF", permissions: LEGACY_ROLE_PERMISSIONS.WAREHOUSE_STAFF, builtin: true, warehouseScoped: true }),
  role({ key: "PACKER", permissions: LEGACY_ROLE_PERMISSIONS.PACKER, builtin: true, warehouseScoped: true }),
  role({ key: "INPUT_STAFF", permissions: LEGACY_ROLE_PERMISSIONS.INPUT_STAFF, builtin: true }),
  role({ key: "STOCK_VIEWER", permissions: LEGACY_ROLE_PERMISSIONS.STOCK_VIEWER, builtin: true }),
];

test("11 peran bawaan tetap valid saat label atau deskripsi diedit", () => {
  assert.equal(SEEDED.length, 11);
  assert.equal(BUILTIN_ROLE_KEYS.length, 11);
  for (const next of SEEDED) {
    assert.deepEqual(validateRolePolicy({ action: "update", next }), [], next.key);
  }
});

test("kunci peran dari label dan bentrok dengan bawaan atau kunci yang ada", () => {
  assert.equal(roleKeyFromLabel("Admin Retur"), "ADMIN_RETUR");
  assert.equal(roleKeyFromLabel("gudang luar"), "GUDANG_LUAR");
  assert.equal(roleKeyFromLabel("A"), "");
  const custom = role({ key: "ADMIN_RETUR", permissions: ["page.inventory"] });
  assert.deepEqual(validateRolePolicy({ action: "create", next: custom, existingKeys: [] }), []);
  assert.equal(validateRolePolicy({ action: "create", next: role({ key: "OWNER", permissions: ["page.inventory"] }) }).some((issue) => issue.code === "reserved_key"), true);
  assert.equal(validateRolePolicy({ action: "create", next: custom, existingKeys: ["ADMIN_RETUR"] }).some((issue) => issue.code === "duplicate_key"), true);
  assert.equal(validateRolePolicy({ action: "create", next: role({ key: "huruf-kecil", permissions: [] }) }).some((issue) => issue.code === "invalid_key"), true);
  assert.equal(validateRolePolicy({ action: "update", next: role({ key: "ADMIN_RETUR", permissions: ["bukan.izin"] }) }).some((issue) => issue.code === "invalid_permission"), true);
});

test("kunci server: admin-only, OWNER tidak kehilangan kelola, dan pemisahan PO", () => {
  for (const permission of ["users.manage", "roles.manage", "data.reset", "po.delete", "transfer.delete"] as const) {
    const issues = validateRolePolicy({ action: "update", next: role({ key: "ADMIN_RETUR", permissions: [permission] }) });
    assert.equal(issues.some((issue) => issue.code === "owner_only_permission"), true, permission);
  }
  const owner = SEEDED[0];
  assert.equal(validateRolePolicy({
    action: "update",
    next: { ...owner, permissions: PERMISSION_KEYS.filter((item) => item !== "roles.manage") },
  }).some((issue) => issue.code === "owner_lock"), true);
  assert.equal(validateRolePolicy({
    action: "update",
    next: { ...owner, permissions: PERMISSION_KEYS.filter((item) => item !== "users.manage") },
  }).some((issue) => issue.code === "owner_lock"), true);
  assert.equal(validateRolePolicy({
    action: "update",
    next: role({ key: "CUSTOM_PO", permissions: ["po.approve", "po.pay"] }),
  }).some((issue) => issue.code === "sod_approve_pay"), true);
  assert.equal(validateRolePolicy({
    action: "update",
    next: role({ key: "CUSTOM_PO", permissions: ["po.create", "po.approve"] }),
  }).some((issue) => issue.code === "sod_create_approve"), true);
  assert.deepEqual(validateRolePolicy({ action: "update", next: owner }), []);
});

test("peran eksternal tidak boleh HPP, semua gudang, PO, atau kelola akses", () => {
  for (const permission of ["cost.view", "warehouse.all", "po.create", "po.receive", "users.manage", "roles.manage"]) {
    const issues = validateRolePolicy({
      action: "update",
      next: role({ key: "GUDANG_MITRA", permissions: [permission], assignableFromHq: false }),
    });
    assert.equal(issues.some((issue) => issue.code === "external_forbidden" || issue.code === "owner_only_permission"), true, permission);
  }
  assert.deepEqual(validateRolePolicy({
    action: "update",
    next: role({ key: "GUDANG_MITRA", permissions: ["page.inventory", "catalog.view"], assignableFromHq: false }),
  }), []);
});

test("peran bawaan tidak bisa dinonaktifkan atau dihapus", () => {
  const owner = SEEDED[0];
  assert.equal(validateRolePolicy({ action: "update", next: { ...owner, active: false } }).some((issue) => issue.code === "builtin_inactive"), true);
  assert.equal(validateRolePolicy({ action: "delete", next: owner }).some((issue) => issue.code === "builtin_delete"), true);
  const custom = role({ key: "ADMIN_RETUR", permissions: ["page.inventory"] });
  assert.deepEqual(validateRolePolicy({ action: "update", next: { ...custom, active: false } }), []);
  assert.deepEqual(validateRolePolicy({ action: "delete", next: custom }), []);
});

test("aksi gudang pada peran custom wajib terikat gudang atau warehouse.all", () => {
  for (const permission of WAREHOUSE_ACTION_PERMISSIONS) {
    const blocked = validateRolePolicy({
      action: "update",
      next: role({ key: "ADMIN_RETUR", permissions: [permission] }),
    });
    assert.equal(blocked.some((issue) => issue.code === "warehouse_scope"), true, permission);
    assert.deepEqual(validateRolePolicy({
      action: "update",
      next: role({ key: "ADMIN_RETUR", permissions: [permission], warehouseScoped: true }),
    }), [], permission);
  }
  assert.deepEqual(validateRolePolicy({
    action: "update",
    next: role({ key: "ADMIN_RETUR", permissions: ["packing.scan", "warehouse.all"] }),
  }), []);
  assert.deepEqual(validateRolePolicy({
    action: "update",
    next: role({ key: "ADMIN_RETUR", permissions: ["mengantar.input", "page.inventory"] }),
  }), []);
});
