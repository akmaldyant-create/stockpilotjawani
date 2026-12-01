/**
 * Salinan predikat dan gate dari main sebelum mesin izin (PR 1b).
 * Hanya dipakai uji kesetaraan. Jangan diimpor dari kode produksi.
 */

import type { UserRole } from "@prisma/client";

const ALL_FEATURE_KEYS = [
  "dashboard",
  "packing-scan",
  "input-mengantar",
  "upload",
  "inventory",
  "products",
  "mutasi",
  "stock-opname",
  "stock-transfer",
  "sales",
  "pembelian",
  "approval",
  "mapping",
  "scalev-stores",
  "import",
  "panduan",
  "audit",
  "user-management",
] as const;

type FeatureKey = (typeof ALL_FEATURE_KEYS)[number];

const FEATURE_KEYS = new Set<string>(ALL_FEATURE_KEYS);

const ROLE_DEFAULT_FEATURES: Record<UserRole, FeatureKey[]> = {
  OWNER: [...ALL_FEATURE_KEYS],
  OPS_ADMIN: [
    "dashboard", "packing-scan", "input-mengantar", "upload", "inventory", "products",
    "mutasi", "stock-opname", "stock-transfer", "sales", "pembelian", "mapping",
    "scalev-stores", "import", "panduan", "audit",
  ],
  WAREHOUSE_STAFF: ["packing-scan", "inventory", "mutasi", "stock-opname", "stock-transfer", "pembelian"],
  PACKER: ["packing-scan"],
  INPUT_STAFF: ["input-mengantar", "inventory"],
  HEAD_ADVERTISER: ["approval", "dashboard", "inventory", "sales"],
  FINANCE: ["pembelian", "dashboard", "inventory", "mutasi", "sales"],
  STOCK_VIEWER: ["inventory"],
};

export function isSuperAdmin(role: string | null | undefined): boolean {
  return role === "OWNER";
}

export function isOpsOrAbove(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "OPS_ADMIN";
}

export function isWarehouseScopedRole(role: string | null | undefined): boolean {
  return role === "WAREHOUSE_STAFF" || role === "PACKER";
}

export function canViewCost(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "FINANCE" || role === "HEAD_ADVERTISER";
}

export function canApprovePo(role: string | null | undefined): boolean {
  return role === "HEAD_ADVERTISER" || role === "OWNER";
}

export function canPayPo(role: string | null | undefined): boolean {
  return role === "FINANCE" || role === "OWNER";
}

export function canManagePo(role: string | null | undefined): boolean {
  return isOpsOrAbove(role);
}

export function canUploadPoAttachment(
  role: string | null | undefined,
  kind: "invoice" | "proof" | string | null,
): boolean {
  if (role === "OWNER" || role === "FINANCE") return true;
  if (role === "OPS_ADMIN" && kind === "invoice") return true;
  return false;
}

export function canReceivePo(
  role: string | null | undefined,
  userWarehouseId: string | null | undefined,
  poWarehouseId: string | null | undefined,
): boolean {
  if (isOpsOrAbove(role)) return true;
  return (
    role === "WAREHOUSE_STAFF" &&
    Boolean(userWarehouseId) &&
    Boolean(poWarehouseId) &&
    userWarehouseId === poWarehouseId
  );
}

export function canScanPacking(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "WAREHOUSE_STAFF" || role === "PACKER";
}

export function canManageTransfers(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "WAREHOUSE_STAFF";
}

export function canManageOpname(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "WAREHOUSE_STAFF";
}

export function canAdjustStock(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "WAREHOUSE_STAFF";
}

export function canManageInputMengantar(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "INPUT_STAFF";
}

export function canManageMasterData(role: string | null | undefined): boolean {
  return isOpsOrAbove(role);
}

export function homePathForRole(role?: string | null): string {
  if (role === "HEAD_ADVERTISER") return "/approval";
  if (role === "FINANCE") return "/pembelian";
  if (role === "INPUT_STAFF") return "/input-mengantar";
  if (role === "WAREHOUSE_STAFF" || role === "PACKER") return "/packing-scan";
  if (role === "STOCK_VIEWER") return "/inventory";
  return "/dashboard";
}

export function effectiveFeatures(role: UserRole | undefined, allowedFeatures: string[] | undefined): FeatureKey[] {
  if (role === "OWNER") return ROLE_DEFAULT_FEATURES.OWNER;
  if (role === "STOCK_VIEWER") return ROLE_DEFAULT_FEATURES.STOCK_VIEWER;
  if (allowedFeatures && allowedFeatures.length > 0) {
    return allowedFeatures.filter((feature): feature is FeatureKey => FEATURE_KEYS.has(feature));
  }
  return role ? ROLE_DEFAULT_FEATURES[role] ?? [] : [];
}

export function deniesProductApi(role: string | null | undefined, method: string, pathname: string): boolean {
  const liteGet = method === "GET" && pathname === "/api/products/lite";
  return role === "STOCK_VIEWER" || role === "INPUT_STAFF" || (role === "PACKER" && !liteGet);
}

export function canViewMovements(role: string | null | undefined): boolean {
  return canViewCost(role) || role === "WAREHOUSE_STAFF";
}

export function canAccessWarehouse(
  role: string | null | undefined,
  userWarehouseId: string | null,
  warehouseId: string,
): boolean {
  if (isOpsOrAbove(role)) return true;
  if (isWarehouseScopedRole(role)) return Boolean(userWarehouseId) && userWarehouseId === warehouseId;
  return false;
}

export function canAdjustWarehouse(
  role: string | null | undefined,
  userWarehouseId: string | null,
  warehouseId: string,
): boolean {
  if (isOpsOrAbove(role)) return true;
  return role === "WAREHOUSE_STAFF" && userWarehouseId === warehouseId;
}

export function dashboardShowsCost(role: string | null | undefined): boolean {
  return role !== "STOCK_VIEWER" && role !== "WAREHOUSE_STAFF";
}

export function dashboardCanBuildPo(role: string | null | undefined, features: readonly string[]): boolean {
  return role === "OWNER" && features.includes("pembelian");
}

export function dashboardCanToggleReorder(role: string | null | undefined): boolean {
  return role === "OWNER";
}

export function isPurchaseStaff(role: string | null | undefined): boolean {
  return role === "WAREHOUSE_STAFF";
}
