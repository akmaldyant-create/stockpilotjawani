import type { AdsReportingCost } from "./ads-reporting-costs";
import { formatScalevApplyFrom } from "./scalev-mapping-history";

export const STOCKPILOT_READ_ONLY_PRODUCT_VIEWS = new Set([
  "sku-catalog",
  "sku-search",
  "ads-reporting-costs",
]);

export type AdsReportingProductRow = {
  sku: string;
  name: string;
  hpp: number | null;
  parentSku?: string | null;
  cost?: AdsReportingCost;
};

export type AdsReportingMappingRow = {
  itemName: string;
  sku: string;
  qtyPerOrder: number;
  offerSku?: string | null;
  reportingParentSku?: string | null;
  isPrimary?: boolean;
  applyToHistory?: boolean | null;
  applyFrom?: Date | string | null;
};

function normalizeSku(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

export function parentSkuFromStockpilotSku(value: unknown) {
  const parts = normalizeSku(value).split("-").filter(Boolean);
  return parts.length >= 2 ? parts.slice(0, 2).join("-") : null;
}

function currentHpp(value: unknown) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function buildAdsReportingCatalogResponse(input: {
  productRows: AdsReportingProductRow[];
  mappingRows: AdsReportingMappingRow[];
  catalogVersion: string;
  page: number;
  limit: number;
  total: number;
}) {
  const products = input.productRows.flatMap((row) => {
    const sku = normalizeSku(row.sku);
    const parentSku = normalizeSku(row.parentSku) || parentSkuFromStockpilotSku(sku);
    if (!sku || !parentSku) return [];
    const product = {
      sku,
      parentSku,
      name: String(row.name ?? "").trim(),
      hpp: currentHpp(row.hpp),
    };
    return [{
      ...product,
      ...(row.cost ? { cost: row.cost } : {}),
    }];
  });
  const mappings = input.page === 1
    ? input.mappingRows.flatMap((row) => {
        const itemName = String(row.itemName ?? "").trim();
        const sku = normalizeSku(row.sku);
        const qtyPerOrder = Number(row.qtyPerOrder);
        if (!itemName || !sku || !Number.isInteger(qtyPerOrder) || qtyPerOrder < 1) return [];
        const offerSku = normalizeSku(row.offerSku);
        const reportingParentSku = normalizeSku(row.reportingParentSku);
        const hasPrimaryEvidence = Boolean(reportingParentSku) || row.isPrimary === true;
        return [{
          itemName,
          sku,
          qtyPerOrder,
          ...(offerSku ? { offerSku } : {}),
          ...(offerSku || hasPrimaryEvidence ? {
            reportingParentSku: reportingParentSku || null,
            isPrimary: row.isPrimary === true,
          } : {}),
          applyToHistory: row.applyToHistory === true,
          applyFrom: formatScalevApplyFrom(row.applyFrom),
        }];
      })
    : [];

  return {
    products,
    mappings,
    catalogVersion: input.catalogVersion,
    total: input.total,
    page: input.page,
    totalPages: Math.ceil(input.total / input.limit),
  };
}
