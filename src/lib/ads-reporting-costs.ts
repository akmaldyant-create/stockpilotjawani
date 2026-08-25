import { createHash } from "node:crypto";

const DAY_MS = 86_400_000;
const JAKARTA_UTC_OFFSET_MS = 7 * 60 * 60 * 1_000;
const AS_OF_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type AdsReportingCostSource =
  | "received"
  | "manual_current"
  | "committed"
  | "initial"
  | "missing";

export type AdsReportingCostQuality = "reconstructed" | "estimated" | "missing";

export type AdsReportingCost = {
  value: number | null;
  asOf: string;
  source: AdsReportingCostSource;
  quality: AdsReportingCostQuality;
  sourceRef: string;
};

export type AdsReportingAsOf = {
  value: string;
  endExclusive: Date;
};

export type AdsReportingCostEvidenceRow = {
  productId: string;
  purchaseOrderId: string;
  purchaseOrderItemId: string;
  status: string;
  effectiveAt: Date;
  price: number;
  qty: number;
};

export type AdsReportingCostInput = {
  productId: string;
  sku: string;
  asOf: AdsReportingAsOf;
  manualHpp: number | null;
  initialHpp: number | null;
  receivedRows: AdsReportingCostEvidenceRow[];
  committedRows: AdsReportingCostEvidenceRow[];
};

/**
 * Parse tanggal reporting sebagai hari bisnis Asia/Jakarta. Nilai kosong atau
 * tanggal kalender mustahil sengaja ditolak, bukan dianggap request legacy.
 */
export function parseAdsReportingAsOf(value: string): AdsReportingAsOf | null {
  if (!AS_OF_PATTERN.test(value)) return null;
  const calendarDate = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== value) {
    return null;
  }

  return {
    value,
    // Pukul 00:00 WIB pada hari berikutnya, direpresentasikan dalam UTC.
    endExclusive: new Date(calendarDate.getTime() + DAY_MS - JAKARTA_UTC_OFFSET_MS),
  };
}

function validCost(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function canonicalEvidence(row: AdsReportingCostEvidenceRow): string | null {
  const price = validCost(row.price);
  const qty = Number(row.qty);
  const effectiveAt = new Date(row.effectiveAt);
  if (
    price == null
    || price <= 0
    || !Number.isFinite(qty)
    || qty <= 0
    || Number.isNaN(effectiveAt.getTime())
    || !row.purchaseOrderId
    || !row.purchaseOrderItemId
  ) {
    return null;
  }

  return JSON.stringify([
    row.purchaseOrderId,
    row.purchaseOrderItemId,
    String(row.status),
    effectiveAt.toISOString(),
    price,
    qty,
  ]);
}

function deterministicSourceRef(input: {
  productId: string;
  sku: string;
  asOf: string;
  source: AdsReportingCostSource;
  evidence: string[];
}) {
  const canonical = JSON.stringify([
    "stockpilot-cost-v1",
    input.productId,
    input.sku.trim().toUpperCase(),
    input.asOf,
    input.source,
    [...input.evidence].sort(),
  ]);
  const digest = createHash("sha256").update(canonical).digest("hex");
  return `stockpilot-cost-v1:${input.source}:${digest}`;
}

function weightedCost(
  rows: AdsReportingCostEvidenceRow[],
  endExclusive: Date,
): { value: number; evidence: string[] } | null {
  let totalValue = 0;
  let totalQty = 0;
  const evidence: string[] = [];

  for (const row of rows) {
    const effectiveAt = new Date(row.effectiveAt);
    if (Number.isNaN(effectiveAt.getTime())) return null;
    if (effectiveAt >= endExclusive) continue;
    const qty = Number(row.qty);
    // Baris qty nol adalah non-contributor yang valid (misalnya item PO yang
    // tidak ikut diterima). Qty negatif/non-finite tetap membatalkan source agar
    // biaya tidak terlihat lengkap dari evidence yang rusak.
    if (!Number.isFinite(qty) || qty < 0) return null;
    if (qty === 0) continue;
    const canonical = canonicalEvidence(row);
    // Satu contributor eligible yang rusak membatalkan kualitas reconstructed.
    // Mengabaikannya dapat membuat weighted cost terlihat valid tetapi understated.
    if (!canonical) return null;
    const price = Number(row.price);
    totalValue += price * qty;
    totalQty += qty;
    evidence.push(canonical);
  }

  if (!(totalQty > 0) || evidence.length === 0) return null;
  const value = totalValue / totalQty;
  return Number.isFinite(value) && value >= 0 ? { value, evidence } : null;
}

function resolvedCost(input: {
  productId: string;
  sku: string;
  asOf: string;
  source: AdsReportingCostSource;
  quality: AdsReportingCostQuality;
  value: number | null;
  evidence: string[];
}): AdsReportingCost {
  return {
    value: input.value,
    asOf: input.asOf,
    source: input.source,
    quality: input.quality,
    sourceRef: deterministicSourceRef(input),
  };
}

/**
 * Policy khusus Advertising Profit. Resolver HPP operasional tetap manual-first;
 * historical reporting harus received-first dan tidak boleh memakai receipt
 * setelah cutoff sebagai biaya reconstructed.
 */
export function resolveAdsReportingCostAsOf(input: AdsReportingCostInput): AdsReportingCost {
  const base = {
    productId: input.productId,
    sku: input.sku,
    asOf: input.asOf.value,
  };
  const received = weightedCost(input.receivedRows, input.asOf.endExclusive);
  if (received) {
    return resolvedCost({
      ...base,
      source: "received",
      quality: "reconstructed",
      value: received.value,
      evidence: received.evidence,
    });
  }

  const manual = validCost(input.manualHpp);
  if (manual != null) {
    return resolvedCost({
      ...base,
      source: "manual_current",
      quality: "estimated",
      value: manual,
      evidence: [JSON.stringify([manual])],
    });
  }

  const committed = weightedCost(input.committedRows, input.asOf.endExclusive);
  if (committed) {
    return resolvedCost({
      ...base,
      source: "committed",
      quality: "estimated",
      value: committed.value,
      evidence: committed.evidence,
    });
  }

  const initial = validCost(input.initialHpp);
  if (initial != null) {
    return resolvedCost({
      ...base,
      source: "initial",
      quality: "estimated",
      value: initial,
      evidence: [JSON.stringify([initial])],
    });
  }

  return resolvedCost({
    ...base,
    source: "missing",
    quality: "missing",
    value: null,
    evidence: [],
  });
}
