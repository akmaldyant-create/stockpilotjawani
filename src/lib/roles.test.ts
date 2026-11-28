import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_USER_ROLES,
  ROLE_LABEL,
  canAdjustStock,
  canApprovePo,
  canManageInputMengantar,
  canManageMasterData,
  canManageOpname,
  canManagePo,
  canManageTransfers,
  canPayPo,
  canReceivePo,
  canScanPacking,
  canUploadPoAttachment,
  canViewCost,
  homePathForRole,
  isOpsOrAbove,
  isSuperAdmin,
  isWarehouseScopedRole,
} from "./roles";

test("semua 8 role memiliki label UI yang sesuai", () => {
  assert.equal(ALL_USER_ROLES.length, 8);
  assert.equal(ROLE_LABEL.OWNER, "Super Admin");
  assert.equal(ROLE_LABEL.OPS_ADMIN, "Admin Ops");
  assert.equal(ROLE_LABEL.WAREHOUSE_STAFF, "Staff Gudang");
  assert.equal(ROLE_LABEL.PACKER, "Staff Packing");
  assert.equal(ROLE_LABEL.INPUT_STAFF, "Staff Input");
  assert.equal(ROLE_LABEL.HEAD_ADVERTISER, "Head Advertiser");
  assert.equal(ROLE_LABEL.FINANCE, "Finance");
  assert.equal(ROLE_LABEL.STOCK_VIEWER, "Viewer Stok");
});

test("matriks wewenang Super Admin vs Admin Ops", () => {
  assert.equal(isSuperAdmin("OWNER"), true);
  assert.equal(isSuperAdmin("OPS_ADMIN"), false);

  assert.equal(isOpsOrAbove("OWNER"), true);
  assert.equal(isOpsOrAbove("OPS_ADMIN"), true);
  assert.equal(isOpsOrAbove("WAREHOUSE_STAFF"), false);

  // Admin Ops pegang operasional harian, tapi diblokir dari aksi sensitif/finansial
  assert.equal(canManageMasterData("OPS_ADMIN"), true);
  assert.equal(canManagePo("OPS_ADMIN"), true);
  assert.equal(canApprovePo("OPS_ADMIN"), false);
  assert.equal(canPayPo("OPS_ADMIN"), false);
  assert.equal(canUploadPoAttachment("OPS_ADMIN", "invoice"), true);
  assert.equal(canUploadPoAttachment("OPS_ADMIN", "proof"), false);

  // Super Admin boleh semua termasuk backup approve & bayar
  assert.equal(canApprovePo("OWNER"), true);
  assert.equal(canPayPo("OWNER"), true);
  assert.equal(canUploadPoAttachment("OWNER", "proof"), true);
});

test("pemisahan role gudang: Staff Gudang vs Staff Packing", () => {
  assert.equal(isWarehouseScopedRole("WAREHOUSE_STAFF"), true);
  assert.equal(isWarehouseScopedRole("PACKER"), true);
  assert.equal(isWarehouseScopedRole("OPS_ADMIN"), false);

  assert.equal(canScanPacking("PACKER"), true);
  assert.equal(canScanPacking("WAREHOUSE_STAFF"), true);
  assert.equal(canScanPacking("INPUT_STAFF"), false);

  // Staff Packing tidak boleh opname, transfer, adjust, atau terima PO
  assert.equal(canManageOpname("PACKER"), false);
  assert.equal(canManageTransfers("PACKER"), false);
  assert.equal(canAdjustStock("PACKER"), false);
  assert.equal(canReceivePo("PACKER", "wh-kediri", "wh-kediri"), false);

  // Staff Gudang boleh opname, transfer, adjust, dan terima PO khusus gudangnya
  assert.equal(canManageOpname("WAREHOUSE_STAFF"), true);
  assert.equal(canManageTransfers("WAREHOUSE_STAFF"), true);
  assert.equal(canAdjustStock("WAREHOUSE_STAFF"), true);
  assert.equal(canReceivePo("WAREHOUSE_STAFF", "wh-kediri", "wh-kediri"), true);
  assert.equal(canReceivePo("WAREHOUSE_STAFF", "wh-kediri", "wh-depok"), false);
  assert.equal(canReceivePo("OPS_ADMIN", null, "wh-depok"), true);
});

test("privasi HPP dan akses Input Mengantar", () => {
  assert.equal(canViewCost("OWNER"), true);
  assert.equal(canViewCost("OPS_ADMIN"), true);
  assert.equal(canViewCost("FINANCE"), true);
  assert.equal(canViewCost("HEAD_ADVERTISER"), true);
  assert.equal(canViewCost("WAREHOUSE_STAFF"), false);
  assert.equal(canViewCost("PACKER"), false);
  assert.equal(canViewCost("INPUT_STAFF"), false);
  assert.equal(canViewCost("STOCK_VIEWER"), false);

  assert.equal(canManageInputMengantar("OWNER"), true);
  assert.equal(canManageInputMengantar("OPS_ADMIN"), true);
  assert.equal(canManageInputMengantar("INPUT_STAFF"), true);
  assert.equal(canManageInputMengantar("WAREHOUSE_STAFF"), false);
  assert.equal(canManageInputMengantar("PACKER"), false);
});

test("homePathForRole mengarahkan tiap role ke halaman awal yang tepat", () => {
  assert.equal(homePathForRole("OWNER"), "/dashboard");
  assert.equal(homePathForRole("OPS_ADMIN"), "/dashboard");
  assert.equal(homePathForRole("WAREHOUSE_STAFF"), "/packing-scan");
  assert.equal(homePathForRole("PACKER"), "/packing-scan");
  assert.equal(homePathForRole("INPUT_STAFF"), "/input-mengantar");
  assert.equal(homePathForRole("HEAD_ADVERTISER"), "/approval");
  assert.equal(homePathForRole("FINANCE"), "/pembelian");
  assert.equal(homePathForRole("STOCK_VIEWER"), "/inventory");
});
