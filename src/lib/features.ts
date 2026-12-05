import type { UserRole } from "@prisma/client";
import {
  isLegacyRoleKey,
  LEGACY_ROLE_PERMISSIONS,
  toSubject,
  type PermissionSubject,
  type RoleLike,
} from "@/lib/permissions";

/**
 * Sumber kebenaran tunggal untuk akses HALAMAN/route (dipakai proxy.ts + nav-items.ts).
 * Default halaman = izin `page.*`. Override allowedFeatures hanya untuk 8 peran lama.
 *
 * PENTING: fitur cuma ngatur AKSES HALAMAN + route. Aksi sensitif memakai izin
 * (bukan nama peran) di masing-masing route dan tidak di-bypass lewat grant fitur.
 */

export type FeatureKey =
  | "dashboard"
  | "packing-scan"
  | "input-mengantar"
  | "upload"
  | "inventory"
  | "products"
  | "mutasi"
  | "stock-opname"
  | "stock-transfer"
  | "sales"
  | "pembelian"
  | "approval"
  | "mapping"
  | "scalev-stores"
  | "import"
  | "panduan"
  | "audit"
  | "user-management";

export interface Feature {
  key: FeatureKey;
  label: string; // buat checklist UI (Bahasa Indonesia)
  pagePrefixes: string[];
  apiGetPrefixes?: string[]; // prefix /api yang boleh GET aja
  apiWritePrefixes?: string[]; // prefix /api yang boleh semua method
  apiPostMatchers?: RegExp[]; // pola /api yang boleh POST (route dinamis)
}

// Reads referensi yang dibutuhin lintas halaman — boleh GET buat semua user aktif.
const BASE_GET_PREFIXES = ["/api/sidebar-alerts", "/api/warehouses", "/api/products"];

const PUBLIC_PREFIXES = ["/api/auth", "/login"];

export const FEATURES: Feature[] = [
  { key: "dashboard", label: "Dashboard", pagePrefixes: ["/dashboard", "/kesehatan-stok"], apiGetPrefixes: ["/api/rop", "/api/inventory-health", "/api/inventory", "/api/sales", "/api/stock-movements", "/api/unmapped-items", "/api/purchase-orders"], apiPostMatchers: [/^\/api\/rop\/sync-restock$/] },
  { key: "packing-scan", label: "Scan Packing & Scan Retur", pagePrefixes: ["/packing-scan"], apiWritePrefixes: ["/api/packing-scan", "/api/returns", "/api/packers", "/api/outbound-orders", "/api/mengantar/sync"], apiGetPrefixes: ["/api/sync-jobs"] },
  { key: "input-mengantar", label: "Input Mengantar", pagePrefixes: ["/input-mengantar"], apiWritePrefixes: ["/api/input-mengantar"], apiGetPrefixes: ["/api/sync-jobs"] },
  { key: "upload", label: "Quick Upload", pagePrefixes: ["/upload"], apiWritePrefixes: ["/api/upload"] },
  { key: "inventory", label: "Stok", pagePrefixes: ["/inventory"], apiWritePrefixes: ["/api/inventory"] },
  { key: "products", label: "Produk", pagePrefixes: ["/products"], apiWritePrefixes: ["/api/products"] },
  { key: "mutasi", label: "Mutasi Stok", pagePrefixes: ["/mutasi", "/movements"], apiWritePrefixes: ["/api/stock-mutations"], apiGetPrefixes: ["/api/stock-movements"] },
  { key: "stock-opname", label: "Stock Opname", pagePrefixes: ["/stock-opname"], apiWritePrefixes: ["/api/opname"] },
  { key: "stock-transfer", label: "Transfer Stok", pagePrefixes: ["/transfer-stok"], apiWritePrefixes: ["/api/stock-transfers"], apiGetPrefixes: ["/api/inventory"] },
  { key: "sales", label: "Sales", pagePrefixes: ["/sales"], apiWritePrefixes: ["/api/sales"], apiGetPrefixes: ["/api/sync-jobs"] },
  { key: "pembelian", label: "Pembelian", pagePrefixes: ["/pembelian"], apiWritePrefixes: ["/api/purchase-orders", "/api/suppliers"] },
  { key: "approval", label: "Approval", pagePrefixes: ["/approval"], apiGetPrefixes: ["/api/purchase-orders"], apiPostMatchers: [/^\/api\/purchase-orders\/[^/]+\/approve$/] },
  { key: "mapping", label: "Mapping", pagePrefixes: ["/mapping"], apiWritePrefixes: ["/api/scalev-mapping", "/api/shopee-mapping", "/api/gudang-mapping", "/api/scalev/sync", "/api/unmapped-items", "/api/unmapped-shopee-items"], apiGetPrefixes: ["/api/mapping", "/api/pending-shopee-orders", "/api/pending-scalev-sales", "/api/sync-jobs"] },
  { key: "scalev-stores", label: "Toko Scalev", pagePrefixes: ["/settings/scalev-stores"], apiWritePrefixes: ["/api/scalev-stores", "/api/scalev"] },
  { key: "import", label: "Import Data", pagePrefixes: ["/import"], apiWritePrefixes: ["/api/import", "/api/mengantar", "/api/reset"], apiGetPrefixes: ["/api/sync-jobs"] },
  { key: "panduan", label: "Panduan", pagePrefixes: ["/panduan"] },
  { key: "audit", label: "Audit Warehouse", pagePrefixes: ["/audit"] },
  { key: "user-management", label: "Manajemen Pengguna", pagePrefixes: ["/settings/users", "/settings/roles"], apiWritePrefixes: ["/api/users", "/api/roles"] },
];

const FEATURE_BY_KEY = new Map<string, Feature>(FEATURES.map((f) => [f.key, f]));

export const ALL_FEATURE_KEYS: FeatureKey[] = FEATURES.map((f) => f.key);

export const ROLE_DEFAULT_FEATURES: Record<UserRole, FeatureKey[]> = {
  OWNER: ALL_FEATURE_KEYS,
  OPS_ADMIN: [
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
    "mapping",
    "scalev-stores",
    "import",
    "panduan",
    "audit",
  ],
  WAREHOUSE_STAFF: ["packing-scan", "inventory", "mutasi", "stock-opname", "stock-transfer", "pembelian"],
  PACKER: ["packing-scan"],
  INPUT_STAFF: ["input-mengantar", "inventory"],
  HEAD_ADVERTISER: ["approval", "dashboard", "inventory", "sales"],
  FINANCE: ["pembelian", "dashboard", "inventory", "mutasi", "sales"],
  STOCK_VIEWER: ["inventory"],
};

/** Halaman dari izin `page.*`, urutan mengikuti daftar izin. */
export function pagesFromPermissions(permissions: readonly string[]): FeatureKey[] {
  const seen = new Set<string>();
  const pages: FeatureKey[] = [];
  for (const permission of permissions) {
    if (!permission.startsWith("page.")) continue;
    const key = permission.slice("page.".length);
    if (!FEATURE_BY_KEY.has(key) || seen.has(key)) continue;
    seen.add(key);
    pages.push(key as FeatureKey);
  }
  return pages;
}

/** Default halaman satu peran lama dari matriks statis (sama dengan seed). */
export function defaultPageFeatures(role: string | null | undefined): FeatureKey[] {
  if (!isLegacyRoleKey(role)) return [];
  return pagesFromPermissions(LEGACY_ROLE_PERMISSIONS[role]);
}

function legacyEffectiveFeatures(
  subject: PermissionSubject,
  allowedFeatures: string[] | null | undefined,
): FeatureKey[] {
  // OWNER selalu penuh, termasuk bila page.* atau override disempitkan.
  if (subject.roleKey === "OWNER") return ROLE_DEFAULT_FEATURES.OWNER;
  const defaults = pagesFromPermissions(subject.permissions);
  // STOCK_VIEWER selalu default halaman perannya. Override tidak berlaku.
  if (subject.roleKey === "STOCK_VIEWER") return defaults;
  if (allowedFeatures && allowedFeatures.length > 0) {
    return allowedFeatures.filter((f): f is FeatureKey => FEATURE_BY_KEY.has(f));
  }
  return defaults;
}

/**
 * Fitur halaman efektif.
 * Semua peran, termasuk 8 peran lama, memakai izin `page.*`.
 * Override `allowedFeatures` hanya untuk 8 key lama: OWNER selalu penuh,
 * STOCK_VIEWER selalu default (`page.*`), override non-kosong menggantikan default.
 * Peran lain mengabaikan override. Matriks statis hanya masuk lewat fallback
 * saat katalog belum ada.
 */
export function effectiveFeatures(
  roleOrSubject: UserRole | RoleLike,
  allowedFeatures?: string[] | null,
): FeatureKey[] {
  const subject = toSubject(roleOrSubject as RoleLike);
  if (!subject?.roleKey) return [];
  if (isLegacyRoleKey(subject.roleKey)) {
    return legacyEffectiveFeatures(subject, allowedFeatures);
  }
  return pagesFromPermissions(subject.permissions);
}

function prefixMatch(prefixes: string[] | undefined, pathname: string): boolean {
  if (!prefixes) return false;
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Apakah path boleh diakses oleh user dengan set fitur ini. */
export function canAccessPath(features: FeatureKey[], pathname: string, method: string): boolean {
  if (pathname === "/") return true; // root → biar app yang redirect
  if (PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  if (method === "GET" && prefixMatch(BASE_GET_PREFIXES, pathname)) return true;

  const isApi = pathname.startsWith("/api/");
  for (const key of features) {
    const f = FEATURE_BY_KEY.get(key);
    if (!f) continue;
    if (!isApi) {
      if (prefixMatch(f.pagePrefixes, pathname)) return true;
    } else {
      if (prefixMatch(f.apiWritePrefixes, pathname)) return true;
      if (method === "GET" && prefixMatch(f.apiGetPrefixes, pathname)) return true;
      if (method === "POST" && f.apiPostMatchers?.some((re) => re.test(pathname))) return true;
    }
  }
  return false;
}

/** Halaman "rumah" buat redirect user yang nyasar ke halaman yang gak boleh. */
export function homePathForFeatures(features: FeatureKey[]): string {
  if (features.includes("dashboard")) return "/dashboard";
  if (features.includes("packing-scan")) return "/packing-scan";
  if (features.includes("approval")) return "/approval";
  const first = FEATURES.find((f) => features.includes(f.key));
  return first?.pagePrefixes[0] ?? "/login";
}
