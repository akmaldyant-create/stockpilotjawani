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

/** Super Admin: kunci penuh (kelola user, reset data, hapus PO/transfer, backup approve/bayar). */
export function isSuperAdmin(role: string | undefined | null): boolean {
  return role === "OWNER";
}

/** Super Admin atau Admin Ops: operasional harian lintas gudang. */
export function isOpsOrAbove(role: string | undefined | null): boolean {
  return role === "OWNER" || role === "OPS_ADMIN";
}

/** Role yang wajib terikat ke 1 gudang tugas. */
export function isWarehouseScopedRole(role: string | undefined | null): boolean {
  return role === "WAREHOUSE_STAFF" || role === "PACKER";
}

/** Boleh melihat HPP, harga beli supplier, dan nominal invoice PO. */
export function canViewCost(role: string | undefined | null): boolean {
  return (
    role === "OWNER" ||
    role === "OPS_ADMIN" ||
    role === "FINANCE" ||
    role === "HEAD_ADVERTISER"
  );
}

/** Boleh approve/reject PO (Head Advertiser + Super Admin sebagai backup). */
export function canApprovePo(role: string | undefined | null): boolean {
  return role === "HEAD_ADVERTISER" || role === "OWNER";
}

/** Boleh menandai PO sudah dibayar (Finance + Super Admin sebagai backup). */
export function canPayPo(role: string | undefined | null): boolean {
  return role === "FINANCE" || role === "OWNER";
}

/** Boleh buat, tandai order, isi harga/resi, dan batalkan PO. */
export function canManagePo(role: string | undefined | null): boolean {
  return isOpsOrAbove(role);
}

/** Boleh upload lampiran PO (invoice: Super Admin/Ops/Finance; bukti bayar: Super Admin/Finance). */
export function canUploadPoAttachment(
  role: string | undefined | null,
  kind: "invoice" | "proof" | string | null,
): boolean {
  if (role === "OWNER" || role === "FINANCE") return true;
  if (role === "OPS_ADMIN" && kind === "invoice") return true;
  return false;
}

/** Boleh menerima barang PO (Super Admin/Ops lintas gudang, Staff Gudang khusus gudangnya). */
export function canReceivePo(
  role: string | undefined | null,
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

/** Boleh scan packing dan scan retur. */
export function canScanPacking(role: string | undefined | null): boolean {
  return (
    role === "OWNER" ||
    role === "OPS_ADMIN" ||
    role === "WAREHOUSE_STAFF" ||
    role === "PACKER"
  );
}

/** Boleh membuat/menerima/membatalkan transfer stok (dengan batas gudang untuk Staff Gudang). */
export function canManageTransfers(role: string | undefined | null): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "WAREHOUSE_STAFF";
}

/** Boleh membuat/menyimpan/menyelesaikan Stock Opname (dengan batas gudang untuk Staff Gudang). */
export function canManageOpname(role: string | undefined | null): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "WAREHOUSE_STAFF";
}

/** Boleh melakukan penyesuaian stok manual (dengan batas gudang untuk Staff Gudang). */
export function canAdjustStock(role: string | undefined | null): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "WAREHOUSE_STAFF";
}

/** Boleh mengoperasikan modul Input Mengantar. */
export function canManageInputMengantar(role: string | undefined | null): boolean {
  return role === "OWNER" || role === "OPS_ADMIN" || role === "INPUT_STAFF";
}

/** Boleh membuat/mengubah/menghapus master produk, mapping, supplier, toko, dan upload data. */
export function canManageMasterData(role: string | undefined | null): boolean {
  return isOpsOrAbove(role);
}

/** Halaman awal default setelah login berdasarkan role. */
export function homePathForRole(role?: string | null): string {
  if (role === "HEAD_ADVERTISER") return "/approval";
  if (role === "FINANCE") return "/pembelian";
  if (role === "INPUT_STAFF") return "/input-mengantar";
  if (role === "WAREHOUSE_STAFF" || role === "PACKER") return "/packing-scan";
  if (role === "STOCK_VIEWER") return "/inventory";
  return "/dashboard";
}
