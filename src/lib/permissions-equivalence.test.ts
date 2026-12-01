import assert from "node:assert/strict";
import test from "node:test";
import type { AccessSession } from "./access";
import { canAccessWarehouse, canAdjustWarehouse } from "./access";
import { FEATURES, canAccessPath, effectiveFeatures as effectiveFeaturesNow } from "./features";
import {
  LEGACY_ROLE_KEYS,
  LEGACY_ROLE_PERMISSIONS,
  LEGACY_WAREHOUSE_SCOPED,
  type LegacyRoleKey,
  type PermissionSubject,
} from "./permissions";
import * as legacy from "./roles.legacy";
import {
  canApprovePo,
  canCorrectOpname,
  canDeletePo,
  canManageInputMengantar,
  canManageMasterData,
  canAdjustStock,
  canManageOpname,
  canManagePo,
  canManageReorder,
  canManageTransfers,
  canMutateStock,
  canPayPo,
  canReceivePo,
  canResetData,
  canScanPacking,
  canUploadPoAttachment,
  canViewCost,
  canViewMovements,
  dashboardCanBuildPo,
  dashboardShowsCost,
  deniesProductApi,
  homePathForRole,
  isOpsOrAbove,
  isOwnWarehouseOperator,
  isSuperAdmin,
  isWarehouseScopedRole,
} from "./roles";

const FEATURE_SETS: Array<string[] | undefined> = [
  undefined,
  [],
  ["dashboard"],
  ["inventory", "pembelian"],
  ["products", "approval", "user-management"],
];

const WAREHOUSES: Array<{ user: string | null; target: string }> = [
  { user: "wh-a", target: "wh-a" },
  { user: "wh-a", target: "wh-b" },
  { user: null, target: "wh-a" },
];

const ATTACHMENT_KINDS = ["invoice", "proof", "other", null] as const;

function subject(role: LegacyRoleKey, warehouseId: string | null): PermissionSubject {
  return {
    roleKey: role,
    permissions: LEGACY_ROLE_PERMISSIONS[role],
    warehouseScoped: LEGACY_WAREHOUSE_SCOPED[role],
    warehouseId,
    roleActive: true,
  };
}

function session(role: LegacyRoleKey, warehouseId: string | null, allowedFeatures: string[]): AccessSession {
  const grant = subject(role, warehouseId);
  return {
    userId: "user-equiv",
    role,
    roleKey: grant.roleKey,
    permissions: grant.permissions,
    warehouseScoped: grant.warehouseScoped,
    warehouseId,
    allowedFeatures,
    isActive: true,
  };
}

test("8 peran lama identik: predikat, gate, gudang, dan override fitur", () => {
  const diffs: string[] = [];
  let compared = 0;

  const check = (label: string, left: unknown, right: unknown) => {
    compared += 1;
    if (left !== right) diffs.push(`${label}: lama=${String(left)} baru=${String(right)}`);
  };

  for (const role of LEGACY_ROLE_KEYS) {
    for (const features of FEATURE_SETS) {
      for (const warehouse of WAREHOUSES) {
        const grant = subject(role, warehouse.user);
        const access = session(role, warehouse.user, features ?? []);
        const where = `${role} fitur=${features ? features.join("+") || "kosong" : "undefined"} gudang=${warehouse.user ?? "null"}/${warehouse.target}`;
        const oldFeatures = legacy.effectiveFeatures(role, features);
        const newFeatures = effectiveFeaturesNow(grant, features);

        check(`${where} isSuperAdmin`, legacy.isSuperAdmin(role), isSuperAdmin(grant));
        check(`${where} isOpsOrAbove`, legacy.isOpsOrAbove(role), isOpsOrAbove(grant));
        check(`${where} isWarehouseScopedRole`, legacy.isWarehouseScopedRole(role), isWarehouseScopedRole(grant));
        check(`${where} canViewCost`, legacy.canViewCost(role), canViewCost(grant));
        check(`${where} canApprovePo`, legacy.canApprovePo(role), canApprovePo(grant));
        check(`${where} canPayPo`, legacy.canPayPo(role), canPayPo(grant));
        check(`${where} canManagePo`, legacy.canManagePo(role), canManagePo(grant));
        check(`${where} canReceivePo`, legacy.canReceivePo(role, warehouse.user, warehouse.target), canReceivePo(grant, warehouse.user, warehouse.target));
        check(`${where} canScanPacking`, legacy.canScanPacking(role), canScanPacking(grant));
        check(`${where} canManageTransfers`, legacy.canManageTransfers(role), canManageTransfers(grant));
        check(`${where} canManageOpname`, legacy.canManageOpname(role), canManageOpname(grant));
        check(`${where} canAdjustStock`, legacy.canAdjustStock(role), canAdjustStock(grant));
        check(`${where} canManageInputMengantar`, legacy.canManageInputMengantar(role), canManageInputMengantar(grant));
        check(`${where} canManageMasterData`, legacy.canManageMasterData(role), canManageMasterData(grant));
        check(`${where} homePath`, legacy.homePathForRole(role), homePathForRole(grant));
        check(`${where} movements`, legacy.canViewMovements(role), canViewMovements(grant));
        check(`${where} stock.mutate`, legacy.isOpsOrAbove(role), canMutateStock(grant));
        check(`${where} opname.correct`, legacy.isOpsOrAbove(role), canCorrectOpname(grant));
        check(`${where} stock-gate PUT`, legacy.isOpsOrAbove(role), isOpsOrAbove(grant));
        check(`${where} po.delete`, legacy.isSuperAdmin(role), canDeletePo(grant));
        check(`${where} data.reset`, legacy.isSuperAdmin(role), canResetData(grant));
        check(`${where} reorder`, legacy.dashboardCanToggleReorder(role), canManageReorder(grant));
        check(`${where} product patch`, legacy.canManageMasterData(role), canManageMasterData(grant));
        check(`${where} showCost`, legacy.dashboardShowsCost(role), dashboardShowsCost(grant));
        check(`${where} canBuildPo`, legacy.dashboardCanBuildPo(role, oldFeatures), dashboardCanBuildPo(grant, newFeatures));
        check(`${where} purchase staff`, legacy.isPurchaseStaff(role), isOwnWarehouseOperator(grant, "po.receive"));
        check(`${where} transfer staff`, legacy.isPurchaseStaff(role), isOwnWarehouseOperator(grant, "transfer.manage"));
        check(`${where} opname staff`, legacy.isPurchaseStaff(role), isOwnWarehouseOperator(grant, "opname.manage"));
        check(`${where} adjust warehouse`, legacy.canAdjustWarehouse(role, warehouse.user, warehouse.target), canAdjustWarehouse(access, warehouse.target));
        check(`${where} access warehouse`, legacy.canAccessWarehouse(role, warehouse.user, warehouse.target), canAccessWarehouse(access, warehouse.target));
        check(`${where} products api`, legacy.deniesProductApi(role, "GET", "/api/products"), deniesProductApi(grant, "GET", "/api/products"));
        check(`${where} products lite`, legacy.deniesProductApi(role, "GET", "/api/products/lite"), deniesProductApi(grant, "GET", "/api/products/lite"));
        check(`${where} products post`, legacy.deniesProductApi(role, "POST", "/api/products"), deniesProductApi(grant, "POST", "/api/products"));
        for (const kind of ATTACHMENT_KINDS) {
          check(`${where} lampiran ${kind ?? "null"}`, legacy.canUploadPoAttachment(role, kind), canUploadPoAttachment(grant, kind));
        }
        check(`${where} jumlah fitur`, oldFeatures.length, newFeatures.length);
        for (let index = 0; index < Math.max(oldFeatures.length, newFeatures.length); index += 1) {
          check(`${where} fitur[${index}]`, oldFeatures[index], newFeatures[index]);
        }

        const paths: Array<{ path: string; method: string }> = [];
        for (const feature of FEATURES) {
          for (const prefix of feature.pagePrefixes) {
            paths.push({ path: prefix, method: "GET" }, { path: `${prefix}/child`, method: "GET" });
          }
          for (const prefix of feature.apiGetPrefixes ?? []) {
            paths.push({ path: prefix, method: "GET" }, { path: `${prefix}/child`, method: "GET" }, { path: prefix, method: "POST" });
          }
          for (const prefix of feature.apiWritePrefixes ?? []) {
            paths.push(
              { path: prefix, method: "GET" },
              { path: prefix, method: "POST" },
              { path: prefix, method: "PUT" },
              { path: `${prefix}/child`, method: "POST" },
            );
          }
        }
        for (const item of paths) {
          check(
            `${where} path ${item.method} ${item.path}`,
            canAccessPath(oldFeatures, item.path, item.method),
            canAccessPath(newFeatures, item.path, item.method),
          );
        }
      }
    }
  }

  console.log(`equivalence compared=${compared} diffs=${diffs.length}`);
  assert.equal(diffs.length, 0, diffs.slice(0, 12).join("\n"));
  assert.ok(compared > 1000);
});

test("default halaman peran lama mengikuti page.*, override tetap menang", () => {
  const ops: PermissionSubject = {
    roleKey: "OPS_ADMIN",
    permissions: [
      ...LEGACY_ROLE_PERMISSIONS.OPS_ADMIN.filter((permission) => permission !== "page.dashboard"),
      "page.approval",
    ],
    warehouseScoped: false,
    warehouseId: null,
    roleActive: true,
  };
  const changed = effectiveFeaturesNow(ops, []);
  assert.equal(changed.includes("dashboard"), false);
  assert.equal(changed.includes("approval"), true);
  assert.equal(changed.includes("inventory"), true);
  assert.deepEqual(effectiveFeaturesNow(ops, ["inventory"]), ["inventory"]);

  const viewer: PermissionSubject = {
    roleKey: "STOCK_VIEWER",
    permissions: ["page.inventory", "page.dashboard"],
    warehouseScoped: false,
    warehouseId: null,
    roleActive: true,
  };
  assert.deepEqual(effectiveFeaturesNow(viewer, ["products", "pembelian"]), ["inventory", "dashboard"]);

  const owner: PermissionSubject = {
    roleKey: "OWNER",
    permissions: ["page.inventory"],
    warehouseScoped: false,
    warehouseId: null,
    roleActive: true,
  };
  assert.deepEqual(effectiveFeaturesNow(owner, ["inventory"]), effectiveFeaturesNow("OWNER", []));
  assert.equal(effectiveFeaturesNow(owner, ["inventory"]).includes("dashboard"), true);

  const custom: PermissionSubject = {
    roleKey: "CS",
    permissions: ["page.dashboard", "page.inventory", "catalog.view"],
    warehouseScoped: false,
    warehouseId: null,
    roleActive: true,
  };
  assert.deepEqual(effectiveFeaturesNow(custom, ["products"]), ["dashboard", "inventory"]);
});
