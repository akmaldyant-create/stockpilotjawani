import assert from "node:assert/strict";
import test from "node:test";
import type { UserRole } from "@prisma/client";
import { canAccessWarehouse, canAdjustWarehouse, type AccessSession } from "./access";
import { ALL_FEATURE_KEYS, canAccessPath, effectiveFeatures, homePathForFeatures } from "./features";

function access(role: AccessSession["role"], warehouseId: string | null): AccessSession {
  return {
    userId: "user-test",
    role,
    warehouseId,
    allowedFeatures: [],
    isActive: true,
  };
}

test("STOCK_VIEWER selalu hanya mendapat fitur inventory", () => {
  const features = effectiveFeatures(
    "STOCK_VIEWER" as UserRole,
    ["products", "pembelian", "user-management"],
  );

  assert.deepEqual(features, ["inventory"]);
  assert.equal(homePathForFeatures(features), "/inventory");
  assert.equal(canAccessPath(features, "/inventory", "GET"), true);
  assert.equal(canAccessPath(features, "/products", "GET"), false);
  assert.equal(canAccessPath(features, "/settings/users", "GET"), false);
});

test("viewer stok tidak pernah boleh menyesuaikan inventory", () => {
  assert.equal(canAdjustWarehouse(access("STOCK_VIEWER", null), "gudang-a"), false);
  assert.equal(canAdjustWarehouse(access("HEAD_ADVERTISER", "gudang-a"), "gudang-a"), false);
  assert.equal(canAdjustWarehouse(access("FINANCE", "gudang-a"), "gudang-a"), false);
});

test("INVENTORY_CONTROL tidak boleh adjust hanya karena warehouse.all", () => {
  const ic: AccessSession = {
    userId: "ic",
    role: "STOCK_VIEWER",
    roleKey: "INVENTORY_CONTROL",
    permissions: ["warehouse.all", "page.inventory", "catalog.view", "master.manage"],
    warehouseScoped: false,
    warehouseId: null,
    allowedFeatures: [],
    isActive: true,
  };
  assert.equal(canAdjustWarehouse(ic, "gudang-a"), false);

  const owner: AccessSession = { ...ic, role: "OWNER", roleKey: "OWNER", permissions: ["stock.adjust", "warehouse.all"] };
  const ops: AccessSession = { ...ic, role: "OPS_ADMIN", roleKey: "OPS_ADMIN", permissions: ["stock.adjust", "warehouse.all"] };
  const staff: AccessSession = {
    ...ic,
    role: "WAREHOUSE_STAFF",
    roleKey: "WAREHOUSE_STAFF",
    permissions: ["stock.adjust"],
    warehouseScoped: true,
    warehouseId: "gudang-a",
  };
  assert.equal(canAdjustWarehouse(owner, "gudang-b"), true);
  assert.equal(canAdjustWarehouse(ops, "gudang-b"), true);
  assert.equal(canAdjustWarehouse(staff, "gudang-a"), true);
  assert.equal(canAdjustWarehouse(staff, "gudang-b"), false);
});

test("penyesuaian inventory dibatasi untuk super admin, admin ops, dan staff gudang", () => {
  assert.equal(canAdjustWarehouse(access("OWNER", null), "gudang-b"), true);
  assert.equal(canAdjustWarehouse(access("OPS_ADMIN", null), "gudang-b"), true);
  assert.equal(canAdjustWarehouse(access("WAREHOUSE_STAFF", "gudang-a"), "gudang-a"), true);
  assert.equal(canAdjustWarehouse(access("WAREHOUSE_STAFF", "gudang-a"), "gudang-b"), false);
  assert.equal(canAdjustWarehouse(access("WAREHOUSE_STAFF", null), "gudang-a"), false);
  assert.equal(canAdjustWarehouse(access("PACKER", "gudang-a"), "gudang-a"), false);
  assert.equal(canAdjustWarehouse(access("INPUT_STAFF", null), "gudang-a"), false);
});

test("OWNER selalu mendapat seluruh fitur walau allowedFeatures lama terisi", () => {
  const features = effectiveFeatures("OWNER" as UserRole, ["inventory"]);
  assert.deepEqual(features, ALL_FEATURE_KEYS);
});

test("canAccessWarehouse fail-closed untuk role non-warehouse dan staff tanpa gudang", () => {
  assert.equal(canAccessWarehouse(access("OWNER", null), "gudang-a"), true);
  assert.equal(canAccessWarehouse(access("OPS_ADMIN", null), "gudang-a"), true);
  assert.equal(canAccessWarehouse(access("WAREHOUSE_STAFF", "gudang-a"), "gudang-a"), true);
  assert.equal(canAccessWarehouse(access("WAREHOUSE_STAFF", "gudang-a"), "gudang-b"), false);
  assert.equal(canAccessWarehouse(access("WAREHOUSE_STAFF", null), "gudang-a"), false);
  assert.equal(canAccessWarehouse(access("PACKER", "gudang-a"), "gudang-a"), true);
  assert.equal(canAccessWarehouse(access("FINANCE", "gudang-a"), "gudang-a"), false);
  assert.equal(canAccessWarehouse(access("HEAD_ADVERTISER", null), "gudang-a"), false);
  assert.equal(canAccessWarehouse(access("INPUT_STAFF", null), "gudang-a"), false);
  assert.equal(canAccessWarehouse(access("STOCK_VIEWER", null), "gudang-a"), false);
});

test("PACKER boleh sync Mengantar & baca progres sync, sedangkan STOCK_VIEWER ditolak di mutasi/movements", () => {
  const packerFeatures = effectiveFeatures("PACKER" as UserRole, undefined);
  assert.equal(canAccessPath(packerFeatures, "/api/mengantar/sync", "POST"), true);
  assert.equal(canAccessPath(packerFeatures, "/api/mengantar/returns/sync", "POST"), false);

  const viewerFeatures = effectiveFeatures("STOCK_VIEWER" as UserRole, undefined);
  assert.equal(canAccessPath(viewerFeatures, "/api/stock-mutations", "GET"), false);
  assert.equal(canAccessPath(viewerFeatures, "/api/stock-movements", "GET"), false);
});
