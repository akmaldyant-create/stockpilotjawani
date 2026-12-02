export interface ApprovalPOItem {
  id: string;
  quantity: number;
  buyPrice: number;
  adjustedPrice: number | null;
  warehouseStock: number | null;
  product: { id: string; sku: string; name: string; category: string | null };
}

export interface ApprovalPO {
  id: string;
  poNumber: string;
  source: string;
  orderDate?: string | null;
  note: string | null;
  shopeeOrderNo: string | null;
  totalInvoice: number | null;
  supplier: { name: string } | null;
  warehouse: { id: string; name: string } | null;
  items: ApprovalPOItem[];
}

export type ApprovalMode = "approve" | "reject";
export type ApprovalDecisionMap = Record<string, ApprovalMode>;

export interface PoApprovalSummary {
  approvedCount: number;
  rejectedCount: number;
  totalItems: number;
  approvedQtyTotal: number;
  estApprovedTotal: number;
  totalBuyAll: number;
  invoiceDiff: number | null;
}

export interface GlobalApprovalSummary {
  totalPos: number;
  totalSkus: number;
  approvedSkus: number;
  rejectedSkus: number;
  approvedUnits: number;
  estApprovedTotal: number;
}

export function initDecisionsForOrders(
  orders: ApprovalPO[],
  prev: ApprovalDecisionMap,
): ApprovalDecisionMap {
  const next: ApprovalDecisionMap = {};
  for (const po of orders) {
    for (const it of po.items) {
      next[it.id] = prev[it.id] ?? "approve";
    }
  }
  return next;
}

export function setAllDecisionsForPo(
  po: ApprovalPO,
  mode: ApprovalMode,
  prev: ApprovalDecisionMap,
): ApprovalDecisionMap {
  const next = { ...prev };
  for (const it of po.items) {
    next[it.id] = mode;
  }
  return next;
}

export function extractApprovalWarehouses(
  orders: ApprovalPO[],
): Array<{ id: string; name: string }> {
  const map = new Map<string, string>();
  for (const po of orders) {
    if (po.warehouse?.id && po.warehouse.name) {
      map.set(po.warehouse.id, po.warehouse.name);
    }
  }
  return Array.from(map.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "id"));
}

export function filterApprovalOrders(
  orders: ApprovalPO[],
  search: string,
  warehouseId: string,
): ApprovalPO[] {
  const wh = warehouseId && warehouseId !== "all" ? warehouseId : "";
  const q = search.trim().toLowerCase();

  return orders.filter((po) => {
    if (wh && po.warehouse?.id !== wh) return false;
    if (!q) return true;

    if (po.poNumber.toLowerCase().includes(q)) return true;
    if (po.shopeeOrderNo?.toLowerCase().includes(q)) return true;
    if (po.supplier?.name.toLowerCase().includes(q)) return true;
    if (po.warehouse?.name.toLowerCase().includes(q)) return true;
    return po.items.some(
      (it) =>
        it.product.sku.toLowerCase().includes(q) ||
        it.product.name.toLowerCase().includes(q),
    );
  });
}

export function computePoApprovalSummary(
  po: ApprovalPO,
  decisions: ApprovalDecisionMap,
): PoApprovalSummary {
  let approvedCount = 0;
  let approvedQtyTotal = 0;
  let estApprovedTotal = 0;
  let totalBuyAll = 0;

  for (const it of po.items) {
    totalBuyAll += it.buyPrice * it.quantity;
    if ((decisions[it.id] ?? "approve") === "approve") {
      approvedCount += 1;
      approvedQtyTotal += it.quantity;
      estApprovedTotal += (it.adjustedPrice ?? it.buyPrice) * it.quantity;
    }
  }

  const totalItems = po.items.length;
  return {
    approvedCount,
    rejectedCount: totalItems - approvedCount,
    totalItems,
    approvedQtyTotal,
    estApprovedTotal,
    totalBuyAll,
    invoiceDiff: po.totalInvoice != null ? po.totalInvoice - totalBuyAll : null,
  };
}

export function computeGlobalApprovalSummary(
  orders: ApprovalPO[],
  decisions: ApprovalDecisionMap,
): GlobalApprovalSummary {
  let totalSkus = 0;
  let approvedSkus = 0;
  let rejectedSkus = 0;
  let approvedUnits = 0;
  let estApprovedTotal = 0;

  for (const po of orders) {
    const s = computePoApprovalSummary(po, decisions);
    totalSkus += s.totalItems;
    approvedSkus += s.approvedCount;
    rejectedSkus += s.rejectedCount;
    approvedUnits += s.approvedQtyTotal;
    estApprovedTotal += s.estApprovedTotal;
  }

  return {
    totalPos: orders.length,
    totalSkus,
    approvedSkus,
    rejectedSkus,
    approvedUnits,
    estApprovedTotal,
  };
}

export function buildApprovalPayload(
  po: ApprovalPO,
  decisions: ApprovalDecisionMap,
) {
  return {
    decisions: po.items.map((it) => {
      const mode = decisions[it.id] ?? "approve";
      return mode === "approve"
        ? { itemId: it.id, approved: true, approvedQty: it.quantity }
        : { itemId: it.id, approved: false, rejectNote: null };
    }),
  };
}

export async function fetchPendingApprovalOrders(): Promise<ApprovalPO[]> {
  const res = await fetch(
    "/api/purchase-orders?statuses=PENDING_APPROVAL&limit=200&includeStock=true",
    { cache: "no-store" },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Gagal memuat data persetujuan");
  }
  return Array.isArray(data?.data) ? (data.data as ApprovalPO[]) : [];
}
