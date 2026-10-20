/**
 * Resolve Scalev order line → StockPilot products.
 *
 * Prefer stable Scalev `variant_unique_id`; fall back to itemName
 * (case-insensitive trim) for CSV uploads and legacy mappings.
 */

export type ScalevMappedProduct = {
  id: string;
  sku: string;
  qtyPerOrder: number;
};

export type ScalevMappingLookupRow = {
  itemName: string;
  scalevVariantUniqueId?: string | null;
  qtyPerOrder: number;
  product: { id: string; sku: string };
};

export type ScalevMappingLookups = {
  byVariantId: Map<string, ScalevMappedProduct[]>;
  byItemName: Map<string, ScalevMappedProduct[]>;
};

export function normalizeScalevItemName(itemName: string): string {
  return itemName.toLowerCase().trim();
}

export function buildScalevMappingLookups(
  mappings: ScalevMappingLookupRow[],
): ScalevMappingLookups {
  const byVariantId = new Map<string, ScalevMappedProduct[]>();
  const byItemName = new Map<string, ScalevMappedProduct[]>();

  for (const mapping of mappings) {
    const entry: ScalevMappedProduct = {
      id: mapping.product.id,
      sku: mapping.product.sku,
      qtyPerOrder: mapping.qtyPerOrder,
    };

    const nameKey = normalizeScalevItemName(mapping.itemName);
    const nameExisting = byItemName.get(nameKey);
    if (nameExisting) nameExisting.push(entry);
    else byItemName.set(nameKey, [entry]);

    const variantId = mapping.scalevVariantUniqueId?.trim();
    if (!variantId) continue;
    const variantExisting = byVariantId.get(variantId);
    if (variantExisting) variantExisting.push(entry);
    else byVariantId.set(variantId, [entry]);
  }

  return { byVariantId, byItemName };
}

export function resolveScalevMappings(
  lookups: ScalevMappingLookups,
  scalevVariantUniqueId: string | null | undefined,
  itemName: string,
): ScalevMappedProduct[] | null {
  const variantId = scalevVariantUniqueId?.trim();
  if (variantId) {
    const byId = lookups.byVariantId.get(variantId);
    if (byId && byId.length > 0) return byId;
  }

  const nameKey = normalizeScalevItemName(itemName);
  if (!nameKey) return null;
  return lookups.byItemName.get(nameKey) ?? null;
}

/** Normalize Scalev order.variants / final_variants into name + optional id + qty. */
export type ScalevOrderVariantLine = {
  itemName: string;
  scalevVariantUniqueId: string | null;
  quantity: number;
};

export type ScalevOrderVariantDetail = {
  product?: number;
  quantity?: number;
  variant?: number;
  variant_unique_id?: string;
};

export function extractScalevOrderVariantLines(order: {
  variants?: Record<string, ScalevOrderVariantDetail> | null;
  final_variants?: Record<string, number> | null;
}): ScalevOrderVariantLine[] {
  const detailed = order.variants;
  if (detailed && Object.keys(detailed).length > 0) {
    const lines: ScalevOrderVariantLine[] = [];
    for (const [rawName, detail] of Object.entries(detailed)) {
      const itemName = rawName.trim();
      const quantity = Number(detail?.quantity) || 0;
      if (!itemName || quantity <= 0) continue;
      const variantId = detail?.variant_unique_id?.trim() || null;
      lines.push({ itemName, scalevVariantUniqueId: variantId, quantity });
    }
    return lines;
  }

  const simple = order.final_variants ?? {};
  const lines: ScalevOrderVariantLine[] = [];
  for (const [rawName, rawQty] of Object.entries(simple)) {
    const itemName = rawName.trim();
    const quantity = Number(rawQty) || 0;
    if (!itemName || quantity <= 0) continue;
    lines.push({ itemName, scalevVariantUniqueId: null, quantity });
  }
  return lines;
}
