import { Prisma } from "@prisma/client";

export const SKU_SEARCH_MIN_QUERY = 2;
export const SKU_SEARCH_MAX_QUERY = 100;

export type SkuSearchHppSource = "manual" | "purchase_avg" | "initial";

export type SkuSearchCostRow = {
  sku: string;
  name: string;
  parentSku: string | null;
  isActive: boolean;
  manualHpp: number | null;
  purchaseAvg: number | null;
  initialHpp: number | null;
};

export type SkuSearchItem = {
  sku: string;
  name: string;
  parentSku: string | null;
  hpp: number | null;
  hppSource: SkuSearchHppSource | null;
  isActive: boolean;
};

/**
 * Rata-rata tertimbang HPP pembelian untuk biaya current.
 * Sama persis dengan view ads-reporting-costs tanpa asOf:
 * utamakan qty/harga PO RECEIVED, kalau belum ada jatuh ke PO selain CANCELLED.
 * `productFilter` hanya mempersempit baris yang dijumlahkan; rumus SUM-nya tidak berubah.
 */
export function purchaseAvgHppSubquery(productFilter: Prisma.Sql = Prisma.empty) {
  return Prisma.sql`
    SELECT poi."productId",
           COALESCE(
             SUM(CASE WHEN po.status = 'RECEIVED'
                      THEN COALESCE(poi."adjustedPrice", poi."buyPrice") * COALESCE(poi."receivedQty", poi.quantity)
                      END)
             / NULLIF(SUM(CASE WHEN po.status = 'RECEIVED'
                               THEN COALESCE(poi."receivedQty", poi.quantity)
                               END), 0),
             SUM(COALESCE(poi."adjustedPrice", poi."buyPrice") * COALESCE(poi."receivedQty", poi.quantity))
             / NULLIF(SUM(COALESCE(poi."receivedQty", poi.quantity)), 0)
           ) AS avg_hpp
    FROM "PurchaseOrderItem" poi
    JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
    WHERE po.status != 'CANCELLED'
    ${productFilter}
    GROUP BY poi."productId"
  `;
}

export function skuSearchNeedle(value: string | null | undefined): string | null {
  const trimmed = String(value ?? "").trim().slice(0, SKU_SEARCH_MAX_QUERY);
  if (trimmed.length < SKU_SEARCH_MIN_QUERY) return null;
  return trimmed;
}

function usableHpp(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

/**
 * Prioritas sama dengan COALESCE(manualHpp, avg_hpp, initialHpp) pada
 * ads-reporting-costs current. Null, non-finite, dan nilai <= 0 dianggap
 * sumber kosong dan tidak menutup sumber berikutnya. hpp null hanya bila
 * ketiga sumber kosong atau 0.
 */
export function resolveSkuSearchHpp(input: {
  manualHpp: unknown;
  purchaseAvg: unknown;
  initialHpp: unknown;
}): { hpp: number | null; hppSource: SkuSearchHppSource | null } {
  const manual = usableHpp(input.manualHpp);
  if (manual != null) return { hpp: manual, hppSource: "manual" };
  const purchaseAvg = usableHpp(input.purchaseAvg);
  if (purchaseAvg != null) return { hpp: purchaseAvg, hppSource: "purchase_avg" };
  const initial = usableHpp(input.initialHpp);
  if (initial != null) return { hpp: initial, hppSource: "initial" };
  return { hpp: null, hppSource: null };
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function toSkuSearchItem(row: SkuSearchCostRow): SkuSearchItem {
  const cost = resolveSkuSearchHpp(row);
  return {
    sku: String(row.sku ?? ""),
    name: String(row.name ?? ""),
    parentSku: textOrNull(row.parentSku),
    hpp: cost.hpp,
    hppSource: cost.hppSource,
    isActive: row.isActive === true,
  };
}
