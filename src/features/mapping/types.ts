import type { UnmappedUrgency } from "@/lib/mapping-unmapped";

export const CATEGORIES = [
  { label: "FASHION", code: "FSN" },
  { label: "KACAMATA", code: "KCM" },
  { label: "PERLENGKAPAN RT", code: "RMT" },
  { label: "AKSESORIS HP", code: "AKH" },
  { label: "KECANTIKAN", code: "KCN" },
  { label: "KESEHATAN", code: "KSH" },
  { label: "ELEKTRONIK", code: "ELT" },
  { label: "PERTANIAN", code: "PRT" },
  { label: "OTOMOTIF", code: "OTM" },
  { label: "OLAHRAGA", code: "OLG" },
  { label: "MAKANAN MINUMAN", code: "MAM" },
] as const;

export type MappingChannel = "scalev" | "shopee" | "mengantar" | "gudang";
export type MappingTab = "unmapped" | "mapped" | "ignored";
export type { UnmappedUrgency };

export interface Mapping {
  id: string;
  itemName: string;
  productId: string;
  qtyPerOrder: number;
  scalevVariantUniqueId?: string | null;
  product: { sku: string; name: string };
}

export interface GudangMapping {
  id: string;
  gudangSku: string;
  productId: string;
  product: { sku: string; name: string };
}

export interface ShopeeMapping {
  id: string;
  skuInduk: string;
  namaVariasi: string;
  productId: string;
  warehouseId: string | null;
  qtyPerOrder: number;
  product: { sku: string; name: string };
  warehouse: { id: string; name: string } | null;
}

export interface UnmappedItemRow {
  id?: string;
  itemName: string;
  scalevVariantUniqueId?: string | null;
  lastSeen?: string | null;
  orderCount?: number;
  storeName?: string | null;
  ignoredAt?: string | null;
  urgency?: UnmappedUrgency;
}

export interface UnmatchedShopeeItem {
  id?: string;
  skuInduk: string;
  namaVariasi: string;
  lastSeen?: string | null;
  orderCount?: number;
  ignoredAt?: string | null;
  urgency?: UnmappedUrgency;
}

export interface ProductLite {
  id: string;
  sku: string;
  name: string;
}

export interface WarehouseOption {
  id: string;
  name: string;
}

export interface StagedProduct {
  productId: string;
  sku: string;
  name: string;
  qtyPerOrder: number;
}

export interface ShopeeStagedProduct extends StagedProduct {
  warehouseId: string | null;
  warehouseName: string | null;
}

export interface PendingCount {
  rows: number;
  totalQty: number;
}

export interface MappingSummary {
  products: number;
  channels: Record<
    MappingChannel,
    {
      mappedRows: number;
      mappedGroups: number;
      unmappedGroups: number;
      ignoredGroups: number;
    }
  >;
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const CHANNEL_LABELS: Record<MappingChannel, string> = {
  scalev: "Scalev",
  mengantar: "Mengantar",
  gudang: "Gudang",
  shopee: "Shopee",
};

export const CHANNEL_DESCRIPTIONS: Record<MappingChannel, string> = {
  scalev: "Hubungkan nama & variant produk dari order Scalev ke SKU Stokin agar penjualan dan potong stok otomatis tercatat.",
  mengantar: "Hubungkan nama barang dari kiriman & retur Mengantar ke SKU Stokin. Mapping yang disimpan otomatis dipakai bersama dengan Scalev.",
  gudang: "Samakan kode SKU dari file laporan gudang dengan SKU Stokin agar upload stok gudang tidak terlewat.",
  shopee: "Hubungkan SKU Induk dan Variasi dari laporan Shopee ke SKU Stokin (serta gudang default bila tetap).",
};
