import { homePathForFeatures, type FeatureKey } from "@/lib/features";
import {
  can,
  effectiveRoleKey,
  isLegacyRoleKey,
  pageFeatureKeys,
  toSubject,
  type LegacyRoleKey,
  type RoleLike,
} from "@/lib/permissions";

export const ALL_USER_ROLES = [
  "OWNER",
  "OPS_ADMIN",
  "WAREHOUSE_STAFF",
  "PACKER",
  "INPUT_STAFF",
  "HEAD_ADVERTISER",
  "FINANCE",
  "STOCK_VIEWER",
] as const;

export type AppUserRole = (typeof ALL_USER_ROLES)[number];

export const ROLE_LABEL: Record<AppUserRole, string> = {
  OWNER: "Super Admin",
  OPS_ADMIN: "Admin Ops",
  WAREHOUSE_STAFF: "Staff Gudang",
  PACKER: "Staff Packing",
  INPUT_STAFF: "Staff Input",
  HEAD_ADVERTISER: "Head Advertiser",
  FINANCE: "Finance",
  STOCK_VIEWER: "Viewer Stok",
};

/** Key peran lama yang dipakai query "OWNER terakhir". Literal tetap di file ini. */
export const OWNER_ROLE_KEY: AppUserRole = "OWNER";

/** Peran awal pada form buat user. Bukan gate keamanan. */
export const NEW_USER_ROLE: AppUserRole = "WAREHOUSE_STAFF";

/**
 * Kolom enum `User.role` untuk sebuah key.
 * Delapan key lama menulis key yang sama. Key di luar enum memakai bayangan paling sempit.
 */
export function enumRoleForKey(key: string): AppUserRole {
  if (isLegacyRoleKey(key)) return key;
  return "STOCK_VIEWER";
}

export function isEffectiveOwner(
  roleKey: string | null | undefined,
  role: string | null | undefined,
): boolean {
  return effectiveRoleKey(roleKey, role) === OWNER_ROLE_KEY;
}

/** Super Admin: kelola user. Setara `users.manage` (hanya OWNER di 8 peran lama). */
export function isSuperAdmin(input: RoleLike): boolean {
  return can(input, "users.manage");
}

/**
 * Super Admin atau Admin Ops. Setara `warehouse.all` untuk 8 peran lama.
 * Bukan izin mutasi manual (`stock.mutate`) dan bukan koreksi SO (`opname.correct`).
 */
export function isOpsOrAbove(input: RoleLike): boolean {
  return can(input, "warehouse.all");
}

/** Peran yang wajib terikat ke 1 gudang tugas. Dibaca dari flag, bukan nama peran. */
export function isWarehouseScopedRole(input: RoleLike): boolean {
  return Boolean(toSubject(input)?.warehouseScoped);
}

export function canViewCost(input: RoleLike): boolean {
  return can(input, "cost.view");
}

export function canApprovePo(input: RoleLike): boolean {
  return can(input, "po.approve");
}

export function canPayPo(input: RoleLike): boolean {
  return can(input, "po.pay");
}

export function canManagePo(input: RoleLike): boolean {
  return can(input, "po.create");
}

/**
 * Upload lampiran. Bukti bayar membuka semua jenis (perilaku OWNER/Finance sekarang).
 * Invoice tanpa bukti bayar hanya untuk jenis invoice.
 */
export function canUploadPoAttachment(
  input: RoleLike,
  kind: "invoice" | "proof" | string | null,
): boolean {
  if (can(input, "po.attach_proof")) return true;
  return kind === "invoice" && can(input, "po.attach_invoice");
}

export function canReceivePo(
  input: RoleLike,
  userWarehouseId: string | null | undefined,
  poWarehouseId: string | null | undefined,
): boolean {
  if (!can(input, "po.receive")) return false;
  if (can(input, "warehouse.all")) return true;
  return Boolean(userWarehouseId) && Boolean(poWarehouseId) && userWarehouseId === poWarehouseId;
}

export function canScanPacking(input: RoleLike): boolean {
  return can(input, "packing.scan");
}

export function canManageTransfers(input: RoleLike): boolean {
  return can(input, "transfer.manage");
}

export function canManageOpname(input: RoleLike): boolean {
  return can(input, "opname.manage");
}

export function canAdjustStock(input: RoleLike): boolean {
  return can(input, "stock.adjust");
}

export function canManageInputMengantar(input: RoleLike): boolean {
  return can(input, "mengantar.input");
}

export function canManageMasterData(input: RoleLike): boolean {
  return can(input, "master.manage");
}

export function canMutateStock(input: RoleLike): boolean {
  return can(input, "stock.mutate");
}

export function canCorrectOpname(input: RoleLike): boolean {
  return can(input, "opname.correct");
}

export function canViewMovements(input: RoleLike): boolean {
  return can(input, "movements.view");
}

export function canDeletePo(input: RoleLike): boolean {
  return can(input, "po.delete");
}

export function canDeleteTransfer(input: RoleLike): boolean {
  return can(input, "transfer.delete");
}

export function canResetData(input: RoleLike): boolean {
  return can(input, "data.reset");
}

export function canManageReorder(input: RoleLike): boolean {
  return can(input, "reorder.manage");
}

/** DTO katalog produk. Peran berizin `packing.scan` tetap boleh GET /api/products/lite. */
export function deniesProductApi(input: RoleLike, method?: string, pathname?: string): boolean {
  if (can(input, "catalog.view")) return false;
  const liteGet = method === "GET" && pathname === "/api/products/lite";
  return !(liteGet && (can(input, "packing.scan") || toSubject(input)?.roleKey === "PACKER"));
}

/**
 * Staff gudang pada satu modul: terikat gudang, pegang izin modul, tidak lintas gudang.
 * Untuk 8 peran lama ini persis `role === WAREHOUSE_STAFF` pada PO, transfer, opname, dan adjust.
 */
export function isOwnWarehouseOperator(input: RoleLike, permission: string): boolean {
  const subject = toSubject(input);
  if (!subject?.warehouseScoped || can(subject, "warehouse.all")) return false;
  return can(subject, permission);
}

/**
 * Dashboard menampilkan HPP untuk semua peran kecuali Viewer Stok dan Staff Gudang.
 * Tidak ada izin yang sama: PACKER dan INPUT_STAFF dengan override dashboard tetap melihat cost.
 * Peran lama memakai aturan nama itu. Peran lain memakai `cost.view`.
 */
export function dashboardShowsCost(input: RoleLike): boolean {
  const subject = toSubject(input);
  if (!subject) return false;
  if (isLegacyRoleKey(subject.roleKey)) {
    return subject.roleKey !== "STOCK_VIEWER" && subject.roleKey !== "WAREHOUSE_STAFF";
  }
  return can(subject, "cost.view");
}

/** Tombol buat PO di dashboard. Hanya OWNER, dan hanya bila halaman pembelian terbuka. */
export function dashboardCanBuildPo(input: RoleLike, features: readonly string[]): boolean {
  return can(input, "reorder.manage") && features.includes("pembelian");
}

/**
 * Dashboard memuat badge untuk setiap peran lama selain Viewer Stok.
 * PACKER dan INPUT_STAFF tetap memanggil endpoint (endpoint sendiri menolak mereka).
 */
export function dashboardLoadsAlerts(input: RoleLike): boolean {
  const subject = toSubject(input);
  if (!subject) return false;
  if (isLegacyRoleKey(subject.roleKey)) return subject.roleKey !== "STOCK_VIEWER";
  return can(subject, "catalog.view");
}

export type UserFeatureMode = "full" | "locked" | "editable" | "hidden";

/**
 * Form user: override halaman hanya untuk 8 peran lama.
 * OWNER selalu penuh, Viewer Stok terkunci, peran lain di antara kedelapan itu bisa diubah.
 * Peran custom mengabaikan override.
 */
export function userFeatureMode(roleKey: string | null | undefined): UserFeatureMode {
  if (!isLegacyRoleKey(roleKey)) return "hidden";
  if (roleKey === "OWNER") return "full";
  if (roleKey === "STOCK_VIEWER") return "locked";
  return "editable";
}

/** Label tampilan. Katalog menang. ROLE_LABEL hanya bila katalog tidak punya label. */
export function displayRoleLabel(roleKey?: string | null, catalogLabel?: string | null): string {
  const fromCatalog = catalogLabel?.trim();
  if (fromCatalog) return fromCatalog;
  if (roleKey && isLegacyRoleKey(roleKey)) return ROLE_LABEL[roleKey];
  if (!roleKey) return "";
  return roleKey.charAt(0) + roleKey.slice(1).toLowerCase().replace(/_/g, " ");
}

/**
 * Tab awal pembelian. Bukan gate keamanan.
 * Finance membuka filter ORDERED, Staff Gudang membuka PAID, peran lain (selain OWNER) "semua".
 */
export function pembelianInitialStatus(input: RoleLike): "ORDERED" | "PAID" | "all" | null {
  const subject = toSubject(input);
  if (!subject) return null;
  if (can(subject, "users.manage")) return null;
  if (can(subject, "po.pay") && !can(subject, "po.create")) return "ORDERED";
  if (isOwnWarehouseOperator(subject, "po.receive")) return "PAID";
  return "all";
}

/** Halaman awal. Delapan key lama tetap ke path lama. Peran lain mengikuti halaman yang dicentang. */
export function homePathForRole(input?: RoleLike): string {
  const subject = toSubject(input ?? null);
  const role = subject?.roleKey;
  if (isLegacyRoleKey(role)) return legacyHomePath(role);
  const features = pageFeatureKeys(subject?.permissions ?? []) as FeatureKey[];
  return homePathForFeatures(features);
}

function legacyHomePath(role: LegacyRoleKey): string {
  if (role === "HEAD_ADVERTISER") return "/approval";
  if (role === "FINANCE") return "/pembelian";
  if (role === "INPUT_STAFF") return "/input-mengantar";
  if (role === "WAREHOUSE_STAFF" || role === "PACKER") return "/packing-scan";
  if (role === "STOCK_VIEWER") return "/inventory";
  return "/dashboard";
}
