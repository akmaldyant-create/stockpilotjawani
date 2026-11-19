export const INVENTORY_SORT_KEYS = ["sku", "name", "warehouse", "category", "quantity", "status"] as const;

export type InventorySortKey = (typeof INVENTORY_SORT_KEYS)[number];
export type InventorySortDir = "asc" | "desc";

export type InventoryListRow = {
  id: string;
  quantity: number;
  product: {
    id: string;
    sku: string;
    name: string;
    category: string | null;
    unit: string;
  };
  warehouse: {
    id: string;
    name: string;
  };
};

/** Sama dengan sort status di klien lama: 0 habis, <10 rendah (termasuk minus), selainnya tersedia. */
export function inventoryStatusRank(quantity: number): 0 | 1 | 2 {
  if (quantity === 0) return 0;
  if (quantity < 10) return 1;
  return 2;
}

export function parseInventorySortKey(value: string | null): InventorySortKey {
  return INVENTORY_SORT_KEYS.includes(value as InventorySortKey) ? (value as InventorySortKey) : "quantity";
}

export function parseInventorySortDir(value: string | null): InventorySortDir {
  return value === "asc" ? "asc" : "desc";
}

/**
 * Urutan utama sama dengan comparator klien lama. Kalau nilai utamanya imbang,
 * tiebreak stabil: nama ASC lalu id ASC (tidak ikut arah sort).
 */
export function compareInventoryRows(
  a: InventoryListRow,
  b: InventoryListRow,
  sortKey: InventorySortKey,
  sortDir: InventorySortDir,
): number {
  let cmp = 0;
  switch (sortKey) {
    case "sku":
      cmp = a.product.sku.localeCompare(b.product.sku);
      break;
    case "name":
      cmp = a.product.name.localeCompare(b.product.name);
      break;
    case "warehouse":
      cmp = a.warehouse.name.localeCompare(b.warehouse.name);
      break;
    case "category":
      cmp = (a.product.category ?? "").localeCompare(b.product.category ?? "");
      break;
    case "quantity":
      cmp = a.quantity - b.quantity;
      break;
    case "status":
      cmp = inventoryStatusRank(a.quantity) - inventoryStatusRank(b.quantity);
      break;
  }
  if (cmp !== 0) return sortDir === "asc" ? cmp : -cmp;
  const nameCmp = a.product.name.localeCompare(b.product.name);
  if (nameCmp !== 0) return nameCmp;
  return a.id.localeCompare(b.id);
}
