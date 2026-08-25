import assert from "node:assert/strict";
import test from "node:test";
import type { UserRole } from "@prisma/client";
import { canAdjustWarehouse, type AccessSession } from "./access";
import { canAccessPath, effectiveFeatures, homePathForFeatures } from "./features";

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

test("penyesuaian inventory dibatasi untuk owner dan gudang staff", () => {
  assert.equal(canAdjustWarehouse(access("OWNER", null), "gudang-b"), true);
  assert.equal(canAdjustWarehouse(access("WAREHOUSE_STAFF", "gudang-a"), "gudang-a"), true);
  assert.equal(canAdjustWarehouse(access("WAREHOUSE_STAFF", "gudang-a"), "gudang-b"), false);
  assert.equal(canAdjustWarehouse(access("WAREHOUSE_STAFF", null), "gudang-a"), false);
});
