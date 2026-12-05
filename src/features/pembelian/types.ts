export interface RopItem {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  smartAvg: number;
  rop: number;
  orderQty: number;
  poActiveQty: number;
  poPendingQty: number;
  pendingOrderQty?: number;
  reorderEnabled?: boolean;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  momentum: string;
  leadTimeDays: number;
  stage?: string;
  pendingOnly?: boolean;
  ropPolicy?: string;
  suggestedOrderQty?: number;
  isManualPick?: boolean;
}

export interface POItem {
  id: string;
  productId: string;
  quantity: number;
  buyPrice: number;
  adjustedPrice: number | null;
  receivedQty: number | null;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED";
  approvedQty: number | null;
  rejectNote: string | null;
  product: { id: string; sku: string; name: string; category: string | null };
}

export interface SupplierType {
  id: string;
  name: string;
  contact: string | null;
}

export interface LastSupplierInfo {
  supplierId: string;
  supplierName: string | null;
  lastBuyPrice: number;
  lastDate: string;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  source: string;
  shopeeOrderNo: string | null;
  supplierId: string | null;
  warehouseId: string | null;
  supplier: SupplierType | null;
  warehouse: { id: string; name: string } | null;
  note: string | null;
  status: "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID" | "RECEIVED" | "CANCELLED";
  orderDate: string;
  receivedDate: string | null;
  totalInvoice: number | null;
  invoiceImageUrl: string | null;
  paymentProofUrl: string | null;
  trackingNo: string | null;
  items: POItem[];
}

export type Tab = "perlu-beli" | "sudah-beli" | "diterima" | "supplier";

export type ActiveStatusFilter = "all" | "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID";

export interface PoStats {
  pendingApproval: number;
  approved: number;
  ordered: number;
  paid: number;
  received: number;
  active: number;
}

export interface SupplierDetail {
  id: string;
  name: string;
  contact: string | null;
  shopeeUrl: string | null;
  note: string | null;
  _count: { purchaseOrders: number };
}

export interface WarehouseOption {
  id: string;
  name: string;
}

export const EMPTY_PO_STATS: PoStats = {
  pendingApproval: 0,
  approved: 0,
  ordered: 0,
  paid: 0,
  received: 0,
  active: 0,
};

export const sourceBadge: Record<string, { label: string }> = {
  shopee: { label: "Shopee" },
  wa: { label: "WA Langganan" },
};

export const poStatusBadge: Record<string, { label: string; className: string }> = {
  PENDING_APPROVAL: { label: "Menunggu Persetujuan", className: "bg-violet-muted text-violet border-violet-border" },
  APPROVED: { label: "Siap Dipesan", className: "bg-indigo-muted text-indigo border-indigo-border" },
  ORDERED: { label: "Belum Bayar", className: "bg-info-muted text-info border-info-border" },
  PAID: { label: "Sudah Bayar", className: "bg-warning-muted text-warning border-warning-border" },
  RECEIVED: { label: "Diterima", className: "bg-success-muted text-success border-success-border" },
  CANCELLED: { label: "Dibatalkan", className: "bg-neutral-muted text-neutral border-neutral-border" },
};

export function extractShopeeUsername(url: string): string | null {
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    if (!u.hostname.includes("shopee")) return null;
    const path = u.pathname.replace(/^\//, "").split("/")[0];
    return path || null;
  } catch {
    return null;
  }
}

export function poTotalBuy(po: PurchaseOrder) {
  return po.items.reduce((s, i) => s + i.buyPrice * i.quantity, 0);
}

export function poTotalQty(po: PurchaseOrder) {
  return po.items.reduce((s, i) => s + i.quantity, 0);
}

export function todayStr(): string {
  const d = new Date();
  const offset = d.getTime() + 7 * 60 * 60 * 1000;
  return new Date(offset).toISOString().split("T")[0];
}

export async function fetchWithRetry(url: string, retries = 3): Promise<Response> {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch { /* retry */ }
    if (i < retries - 1) await new Promise((r) => setTimeout(r, 500 * (i + 1)));
  }
  return fetch(url);
}
