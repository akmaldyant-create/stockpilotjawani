import assert from "node:assert/strict";
import test from "node:test";
import { planUserUpdate } from "./user-admin-patch";

const custom = {
  role: "STOCK_VIEWER",
  roleKey: "ADMIN_RETUR",
  isActive: true,
  warehouseId: "wh-bogor",
};

test("edit nama saja tidak menimpa roleKey custom dan tidak mengosongkan gudang", () => {
  const plan = planUserUpdate(custom, { name: "Nama Baru" });
  assert.equal(plan.nextKey, "ADMIN_RETUR");
  assert.equal(plan.missingWarehouse, false);
  assert.deepEqual(plan.data, { name: "Nama Baru" });
  assert.equal("roleKey" in plan.data, false);
  assert.equal("role" in plan.data, false);
  assert.equal("warehouseId" in plan.data, false);
});

test("menyimpan ulang bayangan enum tidak menimpa roleKey custom", () => {
  const plan = planUserUpdate(custom, { name: "Nama Baru", role: "STOCK_VIEWER", warehouseId: "wh-bogor" });
  assert.equal(plan.nextKey, "ADMIN_RETUR");
  assert.equal(plan.data.roleKey, undefined);
  assert.equal(plan.data.role, undefined);
  assert.equal(plan.data.warehouseId, "wh-bogor");
});

test("ganti peran enum menulis role dan roleKey, lalu melepas gudang bila peran tidak terikat", () => {
  const plan = planUserUpdate(custom, { role: "FINANCE" });
  assert.equal(plan.nextKey, "FINANCE");
  assert.equal(plan.data.role, "FINANCE");
  assert.equal(plan.data.roleKey, "FINANCE");
  assert.equal(plan.data.warehouseId, null);
  assert.equal(plan.data.allowedFeatures, undefined);
});
