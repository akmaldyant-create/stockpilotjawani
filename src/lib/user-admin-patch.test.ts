import assert from "node:assert/strict";
import test from "node:test";
import { planUserUpdate, userFormSaveFields } from "./user-admin-patch";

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

test("mengirim peran efektif yang sama tidak menimpa roleKey custom", () => {
  const plan = planUserUpdate(custom, { name: "Nama Baru", role: "ADMIN_RETUR", warehouseId: "wh-bogor" });
  assert.equal(plan.nextKey, "ADMIN_RETUR");
  assert.equal(plan.invalidRole, false);
  assert.equal(plan.data.roleKey, undefined);
  assert.equal(plan.data.role, undefined);
  assert.equal(plan.data.warehouseId, "wh-bogor");
});

test("memilih peran enum dari user custom mengganti roleKey", () => {
  const plan = planUserUpdate(custom, { role: "FINANCE" });
  assert.equal(plan.nextKey, "FINANCE");
  assert.equal(plan.data.role, "FINANCE");
  assert.equal(plan.data.roleKey, "FINANCE");
});

test("user lama yang ganti peran mengirim role dan tersimpan", () => {
  const editing = { role: "OPS_ADMIN", roleKey: null };
  const fields = userFormSaveFields({ editing, role: "FINANCE", features: ["dashboard", "inventory"] });
  assert.equal(fields.role, "FINANCE");
  assert.deepEqual(fields.allowedFeatures, ["dashboard", "inventory"]);

  const plan = planUserUpdate(
    { role: "OPS_ADMIN", roleKey: null, isActive: true, warehouseId: null },
    { name: "Nama Baru", role: fields.role, allowedFeatures: fields.allowedFeatures },
  );
  assert.equal(plan.data.role, "FINANCE");
  assert.equal(plan.data.roleKey, "FINANCE");
  assert.deepEqual(plan.data.allowedFeatures, ["dashboard", "inventory"]);
});

test("ganti ke OWNER mengosongkan allowedFeatures karena peran yang akan disimpan terkunci", () => {
  const fields = userFormSaveFields({
    editing: { role: "OPS_ADMIN", roleKey: "OPS_ADMIN" },
    role: "OWNER",
    features: ["dashboard"],
  });
  assert.equal(fields.role, "OWNER");
  assert.deepEqual(fields.allowedFeatures, []);
});

test("user custom yang hanya diedit namanya tidak kehilangan roleKey dan mengabaikan override", () => {
  const fields = userFormSaveFields({
    editing: custom,
    role: "ADMIN_RETUR",
    features: ["inventory"],
  });
  assert.equal(fields.role, undefined);
  assert.deepEqual(fields.allowedFeatures, []);

  const plan = planUserUpdate(custom, { name: "Nama Baru", allowedFeatures: fields.allowedFeatures }, {
    key: "ADMIN_RETUR",
    active: true,
    warehouseScoped: false,
  });
  assert.equal(plan.nextKey, "ADMIN_RETUR");
  assert.equal(plan.invalidRole, false);
  assert.equal(plan.data.roleKey, undefined);
  assert.equal(plan.data.role, undefined);
  assert.equal(plan.data.warehouseId, undefined);
  assert.equal(plan.data.allowedFeatures, undefined);
});

test("simpan nama peran lama mengikuti flag gudang katalog", () => {
  const finance = { role: "FINANCE", roleKey: null, isActive: true, warehouseId: null };
  const kept = planUserUpdate(
    finance,
    { name: "Nama Baru", warehouseId: "wh-kediri" },
    { key: "FINANCE", active: true, warehouseScoped: true },
  );
  assert.equal(kept.nextKey, "FINANCE");
  assert.equal(kept.data.role, undefined);
  assert.equal(kept.data.roleKey, undefined);
  assert.equal(kept.data.warehouseId, "wh-kediri");
  assert.equal(kept.missingWarehouse, false);

  const cleared = planUserUpdate(
    { ...finance, warehouseId: "wh-kediri" },
    { name: "Nama Baru", warehouseId: "wh-kediri" },
    { key: "FINANCE", active: true, warehouseScoped: false },
  );
  assert.equal(cleared.data.warehouseId, null);
  assert.equal(cleared.missingWarehouse, false);
});

test("ganti peran enum menulis role dan roleKey, lalu melepas gudang bila peran tidak terikat", () => {
  const plan = planUserUpdate(custom, { role: "FINANCE" });
  assert.equal(plan.nextKey, "FINANCE");
  assert.equal(plan.data.role, "FINANCE");
  assert.equal(plan.data.roleKey, "FINANCE");
  assert.equal(plan.data.warehouseId, null);
  assert.equal(plan.data.allowedFeatures, undefined);
});
