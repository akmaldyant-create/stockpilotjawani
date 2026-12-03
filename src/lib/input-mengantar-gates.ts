export type SkuShortage = {
  sku: string;
  warehouse: string;
  needed: number;
  ordersCount: number;
  available: number;
};

export type PostStockGateBucket = "bad_kodepos" | "needs_review" | "ready";

export type PostStockGateResult = {
  bucket: PostStockGateBucket;
  suggestedKodepos: string | null;
  validationNote: string | null;
  needsReviewReason: string | null;
  suggestedWarehouse: null;
};

/**
 * Parse catatan kekurangan stok dari `classifyOrdersForSendDetailed()`.
 * Mendukung SKU yang mengandung spasi, koma, garis miring, atau tanda hubung
 * (mis. `PKN-SLF-Hitam, 4XL` atau `KEC-ZLA-BLACK 07`).
 */
export function parseShortages(note: string | null): SkuShortage[] {
  if (!note) return [];
  const re =
    /SKU\s+(.+?)\s+@\s+gudang\s+([^:]+):\s+butuh total\s+(\d+)\s+dari\s+(\d+)\s+order\s+\([^)]*\),\s+stok cuma\s+(\d+)\./g;
  const out: SkuShortage[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(note))) {
    const sku = m[1].trim();
    const warehouse = m[2].trim();
    if (!sku || !warehouse) continue;
    out.push({
      sku,
      warehouse,
      needed: Number(m[3]),
      ordersCount: Number(m[4]),
      available: Number(m[5]),
    });
  }
  return out;
}

/**
 * Satu sumber kebenaran transisi gerbang pasca-stok:
 * kodepos -> catatan order (notes) -> mapping CS Mengantar -> ready.
 */
export function resolvePostStockGate(input: {
  kodeposValid: boolean;
  kodeposSuggestion?: string | null;
  kodeposNote?: string | null;
  pendingNotes: boolean;
  assigneeIssue: string | null;
}): PostStockGateResult {
  if (!input.kodeposValid) {
    return {
      bucket: "bad_kodepos",
      suggestedKodepos: input.kodeposSuggestion ?? null,
      validationNote: input.kodeposNote ?? null,
      needsReviewReason: null,
      suggestedWarehouse: null,
    };
  }
  if (input.pendingNotes) {
    return {
      bucket: "needs_review",
      suggestedKodepos: null,
      validationNote: null,
      needsReviewReason: null,
      suggestedWarehouse: null,
    };
  }
  if (input.assigneeIssue) {
    return {
      bucket: "needs_review",
      suggestedKodepos: null,
      validationNote: input.assigneeIssue,
      needsReviewReason: "assignee_unmapped",
      suggestedWarehouse: null,
    };
  }
  return {
    bucket: "ready",
    suggestedKodepos: null,
    validationNote: null,
    needsReviewReason: null,
    suggestedWarehouse: null,
  };
}
