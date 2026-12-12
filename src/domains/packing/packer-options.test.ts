import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildEligiblePackerUsers,
  selectPackerOptions,
  type PackerRoleDefinitionRow,
  type PackerUserRow,
} from "./packer-options";

const ROLE_DEFS: PackerRoleDefinitionRow[] = [
  {
    key: "OWNER",
    active: true,
    warehouseScoped: false,
    permissions: ["page.packing-scan", "packing.scan", "warehouse.all"],
  },
  {
    key: "OPS_ADMIN",
    active: true,
    warehouseScoped: false,
    permissions: ["page.packing-scan", "packing.scan", "warehouse.all"],
  },
  {
    key: "GUDANG_LUAR",
    active: true,
    warehouseScoped: true,
    permissions: ["page.packing-scan", "packing.scan"],
  },
  {
    key: "CUSTOM_PACKER",
    active: true,
    warehouseScoped: true,
    permissions: ["page.packing-scan", "packing.scan"],
  },
  {
    key: "FINANCE",
    active: true,
    warehouseScoped: false,
    permissions: ["page.pembelian", "cost.view"],
  },
  {
    key: "HEAD_ADVERTISER",
    active: true,
    warehouseScoped: false,
    permissions: ["page.approval", "page.dashboard"],
  },
  {
    key: "CS",
    active: true,
    warehouseScoped: false,
    permissions: ["page.inventory"],
  },
  {
    key: "PACKER",
    active: false,
    warehouseScoped: true,
    permissions: ["page.packing-scan", "packing.scan"],
  },
];

const USERS: PackerUserRow[] = [
  {
    id: "u-owner",
    name: "Achmad Owner",
    role: "OWNER",
    roleKey: "OWNER",
    warehouseId: null,
    isActive: true,
  },
  {
    id: "u-ops",
    name: "Moch. Difan Agung",
    role: "OPS_ADMIN",
    roleKey: "OPS_ADMIN",
    warehouseId: null,
    isActive: true,
  },
  {
    id: "u-kediri",
    name: "Budi Kediri",
    role: "STOCK_VIEWER",
    roleKey: "CUSTOM_PACKER",
    warehouseId: "wh-kediri",
    isActive: true,
  },
  {
    id: "u-bogor",
    name: "Gudang Bogor",
    role: "STOCK_VIEWER",
    roleKey: "GUDANG_LUAR",
    warehouseId: "wh-bogor",
    isActive: true,
  },
  {
    id: "u-depok",
    name: "Gudang Depok",
    role: "STOCK_VIEWER",
    roleKey: "GUDANG_LUAR",
    warehouseId: "wh-depok",
    isActive: true,
  },
  {
    id: "u-unassigned-scoped",
    name: "Scoped Tanpa Gudang",
    role: "STOCK_VIEWER",
    roleKey: "CUSTOM_PACKER",
    warehouseId: null,
    isActive: true,
  },
  {
    id: "u-finance",
    name: "Siti Finance",
    role: "FINANCE",
    roleKey: "FINANCE",
    warehouseId: null,
    isActive: true,
  },
  {
    id: "u-head-adv",
    name: "Riko Advertiser",
    role: "HEAD_ADVERTISER",
    roleKey: "HEAD_ADVERTISER",
    warehouseId: null,
    isActive: true,
  },
  {
    id: "u-cs",
    name: "Dina CS",
    role: "STOCK_VIEWER",
    roleKey: "CS",
    warehouseId: null,
    isActive: true,
  },
  {
    id: "u-inactive",
    name: "Nonaktif User",
    role: "OPS_ADMIN",
    roleKey: "OPS_ADMIN",
    warehouseId: null,
    isActive: false,
  },
  {
    id: "u-blank",
    name: "   ",
    role: "OPS_ADMIN",
    roleKey: "OPS_ADMIN",
    warehouseId: null,
    isActive: true,
  },
];

describe("buildEligiblePackerUsers", () => {
  it("keeps only active users with packing.scan permission and non-empty names", () => {
    const eligible = buildEligiblePackerUsers(USERS, ROLE_DEFS);
    assert.deepEqual(
      eligible.map((u) => u.name),
      [
        "Achmad Owner",
        "Moch. Difan Agung",
        "Budi Kediri",
        "Gudang Bogor",
        "Gudang Depok",
        "Scoped Tanpa Gudang",
      ],
    );
  });

  it("falls back to legacy static grant when legacy role definition is inactive", () => {
    const legacyUsers: PackerUserRow[] = [
      {
        id: "u-legacy",
        name: "Legacy Packer",
        role: "PACKER",
        roleKey: "PACKER",
        warehouseId: "wh-kediri",
        isActive: true,
      },
    ];
    const eligible = buildEligiblePackerUsers(legacyUsers, ROLE_DEFS);
    assert.deepEqual(eligible, [
      {
        id: "u-legacy",
        name: "Legacy Packer",
        warehouseId: "wh-kediri",
        warehouseScoped: true,
      },
    ]);
  });
});

describe("selectPackerOptions", () => {
  const eligible = buildEligiblePackerUsers(USERS, ROLE_DEFS);

  it("returns all eligible packers sorted alphabetically and deduplicated case-insensitively when warehouseId is null", () => {
    const duplicated = [
      ...eligible,
      {
        id: "u-dup",
        name: "moch. difan agung",
        warehouseId: null,
        warehouseScoped: false,
      },
    ];
    const options = selectPackerOptions({
      eligibleUsers: duplicated,
      warehouseId: null,
      defaultOpsWarehouseId: "wh-kediri",
    });

    assert.deepEqual(
      options.map((o) => o.name),
      [
        "Achmad Owner",
        "Budi Kediri",
        "Gudang Bogor",
        "Gudang Depok",
        "Moch. Difan Agung",
        "Scoped Tanpa Gudang",
      ],
    );
  });

  it("includes Kediri packers and cross-warehouse ops accounts when Kediri is selected, excluding Bogor/Depok/unassigned", () => {
    const options = selectPackerOptions({
      eligibleUsers: eligible,
      warehouseId: "wh-kediri",
      defaultOpsWarehouseId: "wh-kediri",
    });

    assert.deepEqual(
      options.map((o) => o.name),
      ["Achmad Owner", "Budi Kediri", "Moch. Difan Agung"],
    );
  });

  it("excludes cross-warehouse ops accounts for non-Kediri warehouse unless they scanned in that warehouse", () => {
    const withoutScan = selectPackerOptions({
      eligibleUsers: eligible,
      warehouseId: "wh-bogor",
      defaultOpsWarehouseId: "wh-kediri",
    });
    assert.deepEqual(
      withoutScan.map((o) => o.name),
      ["Gudang Bogor"],
    );

    const withScan = selectPackerOptions({
      eligibleUsers: eligible,
      warehouseId: "wh-bogor",
      defaultOpsWarehouseId: "wh-kediri",
      scannedNamesInWarehouse: ["  moch. difan agung "],
    });
    assert.deepEqual(
      withScan.map((o) => o.name),
      ["Gudang Bogor", "Moch. Difan Agung"],
    );
  });

  it("excludes warehouse-scoped users with null warehouseId when a specific warehouse is selected", () => {
    const options = selectPackerOptions({
      eligibleUsers: eligible,
      warehouseId: "wh-depok",
      defaultOpsWarehouseId: "wh-kediri",
    });
    assert.deepEqual(
      options.map((o) => o.name),
      ["Gudang Depok"],
    );
  });
});
