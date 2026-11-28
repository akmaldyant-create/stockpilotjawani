import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeOutboundWarehouse,
  packingListWarehouseWhere,
  resolveScanWarehouse,
} from "./packing-scan-warehouse";

const kediri = { id: "wh-kediri", name: "Kediri" };
const bogor = { id: "wh-bogor", name: "Bogor" };

test("staf Kediri memotong Kediri untuk Shopee yang belum punya gudang", () => {
  const result = resolveScanWarehouse({
    role: "WAREHOUSE_STAFF",
    accountWarehouseId: kediri.id,
    accountWarehouseName: kediri.name,
    orderWarehouseId: null,
    orderWarehouseName: null,
    channel: "shopee",
  });
  assert.deepEqual(result, { ok: true, warehouseId: kediri.id });
});

test("staf Kediri ditolak kalau pesanan Mengantar untuk Bogor", () => {
  const result = resolveScanWarehouse({
    role: "WAREHOUSE_STAFF",
    accountWarehouseId: kediri.id,
    accountWarehouseName: kediri.name,
    orderWarehouseId: bogor.id,
    orderWarehouseName: bogor.name,
    channel: "mengantar",
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error, /Bogor/);
    assert.match(result.error, /Kediri/);
    assert.match(result.error, /Cek gudangnya lagi/);
  }
});

test("owner yang akunnya Kediri memotong Kediri untuk Shopee tanpa gudang", () => {
  const result = resolveScanWarehouse({
    role: "OWNER",
    accountWarehouseId: kediri.id,
    accountWarehouseName: kediri.name,
    orderWarehouseId: null,
    orderWarehouseName: null,
    channel: "shopee",
  });
  assert.deepEqual(result, { ok: true, warehouseId: kediri.id });
});

test("owner Kediri boleh scan pesanan yang sudah untuk Kediri", () => {
  const result = resolveScanWarehouse({
    role: "OWNER",
    accountWarehouseId: kediri.id,
    accountWarehouseName: kediri.name,
    orderWarehouseId: kediri.id,
    orderWarehouseName: kediri.name,
    channel: "mengantar",
  });
  assert.deepEqual(result, { ok: true, warehouseId: kediri.id });
});

test("owner Kediri ditolak untuk pesanan Bogor", () => {
  const result = resolveScanWarehouse({
    role: "OWNER",
    accountWarehouseId: kediri.id,
    accountWarehouseName: kediri.name,
    orderWarehouseId: bogor.id,
    orderWarehouseName: bogor.name,
    channel: "mengantar",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Cek gudangnya lagi/);
});

test("channel selain Shopee tanpa gudang ditolak", () => {
  const result = resolveScanWarehouse({
    role: "WAREHOUSE_STAFF",
    accountWarehouseId: kediri.id,
    accountWarehouseName: kediri.name,
    orderWarehouseId: null,
    orderWarehouseName: null,
    channel: "mengantar",
  });
  assert.equal(result.ok, false);
});

test("gudang antrian: sama tetap, beda atau kosong dikunci saat scan", () => {
  assert.equal(mergeOutboundWarehouse(kediri.id, kediri.id), kediri.id);
  assert.equal(mergeOutboundWarehouse(kediri.id, null), null);
  assert.equal(mergeOutboundWarehouse(null, kediri.id), null);
  assert.equal(mergeOutboundWarehouse(kediri.id, bogor.id), null);
  assert.equal(mergeOutboundWarehouse(null, null), null);
});

test("antrian staf mencakup gudangnya dan Shopee yang belum punya gudang", () => {
  assert.deepEqual(
    packingListWarehouseWhere({
      role: "WAREHOUSE_STAFF",
      staffWarehouseId: kediri.id,
      requestedWarehouseId: null,
      status: "PENDING",
    }),
    {
      OR: [
        { warehouseId: kediri.id },
        { warehouseId: null, channel: "shopee" },
      ],
    },
  );
  assert.deepEqual(
    packingListWarehouseWhere({
      role: "WAREHOUSE_STAFF",
      staffWarehouseId: kediri.id,
      requestedWarehouseId: bogor.id,
      status: "SCANNED",
    }),
    { warehouseId: kediri.id },
  );
});

test("PACKER Kediri terikat ke Kediri dan OPS_ADMIN memakai gudang default Kediri", () => {
  assert.deepEqual(
    resolveScanWarehouse({
      role: "PACKER",
      accountWarehouseId: kediri.id,
      accountWarehouseName: kediri.name,
      orderWarehouseId: null,
      orderWarehouseName: null,
      channel: "shopee",
    }),
    { ok: true, warehouseId: kediri.id },
  );
  assert.equal(
    resolveScanWarehouse({
      role: "PACKER",
      accountWarehouseId: kediri.id,
      accountWarehouseName: kediri.name,
      orderWarehouseId: bogor.id,
      orderWarehouseName: bogor.name,
      channel: "mengantar",
    }).ok,
    false,
  );
  assert.deepEqual(
    resolveScanWarehouse({
      role: "OPS_ADMIN",
      accountWarehouseId: kediri.id,
      accountWarehouseName: kediri.name,
      orderWarehouseId: null,
      orderWarehouseName: null,
      channel: "shopee",
    }),
    { ok: true, warehouseId: kediri.id },
  );
  assert.equal(
    resolveScanWarehouse({
      role: "INPUT_STAFF",
      accountWarehouseId: kediri.id,
      accountWarehouseName: kediri.name,
      orderWarehouseId: kediri.id,
      orderWarehouseName: kediri.name,
      channel: "mengantar",
    }).ok,
    false,
  );
});
