export type PoOverrideReasonTag = "NO_ROP_SUGGESTION" | "PENDING_ONLY" | "ABOVE_ROP";

export interface PoOverrideItemInput {
  productId: string;
  sku: string;
  name: string;
  requestedQty: number;
  suggestedQty: number;
  pendingOnly?: boolean;
  smartAvg?: number;
  unitPrice?: number;
}

export interface PoOverrideItemCheck {
  productId: string;
  sku: string;
  name: string;
  requestedQty: number;
  suggestedQty: number;
  excessQty: number;
  excessValue: number;
  pendingOnly: boolean;
  smartAvg: number;
  reasonTag: PoOverrideReasonTag;
}

export interface PoOverrideEvaluation {
  isOverride: boolean;
  overrideItems: PoOverrideItemCheck[];
  totalRequested: number;
  totalSuggested: number;
  totalExcess: number;
  totalExcessValue: number;
}

export interface ParsedPoOverrideNote {
  isOverride: true;
  requester: string;
  reason: string;
  requestedQty: number | null;
  suggestedQty: number | null;
  overrideSkuCount: number | null;
  cleanNote: string;
}

const OVERRIDE_PREFIX = "[PO_OVERRIDE]";

function sanitizeField(value: string): string {
  return value.replace(/[|\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

export function evaluatePoOverride(items: readonly PoOverrideItemInput[]): PoOverrideEvaluation {
  const overrideItems: PoOverrideItemCheck[] = [];
  let totalRequested = 0;
  let totalSuggested = 0;
  let totalExcess = 0;
  let totalExcessValue = 0;

  for (const item of items) {
    const requestedQty = Math.max(0, Math.round(item.requestedQty || 0));
    const suggestedQty = Math.max(0, Math.round(item.suggestedQty || 0));
    if (requestedQty <= 0) continue;

    totalRequested += requestedQty;
    totalSuggested += suggestedQty;

    if (requestedQty > suggestedQty) {
      const excessQty = requestedQty - suggestedQty;
      const unitPrice = item.unitPrice && Number.isFinite(item.unitPrice) && item.unitPrice > 0
        ? item.unitPrice
        : 0;
      const excessValue = excessQty * unitPrice;
      const pendingOnly = Boolean(item.pendingOnly);
      const reasonTag: PoOverrideReasonTag =
        suggestedQty <= 0
          ? pendingOnly
            ? "PENDING_ONLY"
            : "NO_ROP_SUGGESTION"
          : "ABOVE_ROP";

      overrideItems.push({
        productId: item.productId,
        sku: item.sku,
        name: item.name,
        requestedQty,
        suggestedQty,
        excessQty,
        excessValue,
        pendingOnly,
        smartAvg: item.smartAvg ?? 0,
        reasonTag,
      });
      totalExcess += excessQty;
      totalExcessValue += excessValue;
    }
  }

  return {
    isOverride: overrideItems.length > 0,
    overrideItems,
    totalRequested,
    totalSuggested,
    totalExcess,
    totalExcessValue,
  };
}

export function encodeOverrideNote(input: {
  requester: string;
  reason: string;
  totalRequested: number;
  totalSuggested: number;
  overrideSkuCount: number;
  userNote?: string | null;
}): string {
  const requester = sanitizeField(input.requester) || "Tidak diisi";
  const reason = sanitizeField(input.reason) || "Override manual";
  const header =
    `${OVERRIDE_PREFIX} Peminta: ${requester} | Alasan: ${reason} | ` +
    `Diminta: ${Math.max(0, Math.round(input.totalRequested))} pcs ` +
    `(Saran ROP: ${Math.max(0, Math.round(input.totalSuggested))} pcs, ` +
    `${Math.max(1, Math.round(input.overrideSkuCount))} SKU)`;
  const extra = (input.userNote ?? "").trim();
  return extra ? `${header}\n${extra}` : header;
}

export function parseOverrideNote(note: string | null | undefined): ParsedPoOverrideNote | null {
  if (!note) return null;
  const trimmed = note.trim();
  if (!trimmed.startsWith(OVERRIDE_PREFIX)) return null;

  const firstNewline = trimmed.indexOf("\n");
  const headerLine = firstNewline >= 0 ? trimmed.slice(0, firstNewline) : trimmed;
  const cleanNote = firstNewline >= 0 ? trimmed.slice(firstNewline + 1).trim() : "";
  const body = headerLine.slice(OVERRIDE_PREFIX.length).trim();
  const segments = body.split("|").map((s) => s.trim());

  let requester = "";
  let reason = "";
  let requestedQty: number | null = null;
  let suggestedQty: number | null = null;
  let overrideSkuCount: number | null = null;

  for (const seg of segments) {
    if (seg.startsWith("Peminta:")) {
      requester = seg.slice("Peminta:".length).trim();
    } else if (seg.startsWith("Alasan:")) {
      reason = seg.slice("Alasan:".length).trim();
    } else if (seg.startsWith("Diminta:")) {
      const reqMatch = seg.match(/Diminta:\s*(\d+)/);
      const sugMatch = seg.match(/Saran ROP:\s*(\d+)/);
      const skuMatch = seg.match(/(\d+)\s*SKU/);
      if (reqMatch) requestedQty = Number(reqMatch[1]);
      if (sugMatch) suggestedQty = Number(sugMatch[1]);
      if (skuMatch) overrideSkuCount = Number(skuMatch[1]);
    }
  }

  return {
    isOverride: true,
    requester: requester || "Tim Ops",
    reason: reason || "PO melebihi saran ROP",
    requestedQty,
    suggestedQty,
    overrideSkuCount,
    cleanNote,
  };
}
