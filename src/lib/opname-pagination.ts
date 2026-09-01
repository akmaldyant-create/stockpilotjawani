export type OpnamePageSummary = {
  totalItems: number;
  filledCount: number;
  missingCount: number;
  diffCount: number;
};

export function adjustOpnameSummaryForDirty(
  summary: OpnamePageSummary,
  dirtyQtys: Record<string, string>,
  originalQtys: Record<string, string>,
  itemMeta: Record<string, { systemQty: number; difference: number | null }>,
) {
  return Object.entries(dirtyQtys).reduce((current, [itemId, value]) => {
    const original = originalQtys[itemId] ?? "";
    const meta = itemMeta[itemId];
    if (original === "" && value !== "") {
      current.filledCount += 1;
      current.missingCount -= 1;
    } else if (original !== "" && value === "") {
      current.filledCount -= 1;
      current.missingCount += 1;
    }
    if (meta) {
      const oldHasDifference = meta.difference !== null && meta.difference !== 0;
      const parsed = value === "" ? null : Number.parseInt(value, 10);
      const newHasDifference = parsed !== null && parsed - meta.systemQty !== 0;
      if (oldHasDifference !== newHasDifference) current.diffCount += newHasDifference ? 1 : -1;
    }
    return current;
  }, { ...summary });
}

export class SavedOpnameIncompleteError extends Error {
  constructor(readonly missingCount: number) {
    super("Stock fisik belum lengkap");
  }
}

export function prepareSavedOpnameItems<T extends {
  id: string;
  productId: string;
  systemQty: number;
  physicalQty: number | null;
}>(items: T[]) {
  const missingCount = items.filter((item) => item.physicalQty === null).length;
  if (missingCount > 0) throw new SavedOpnameIncompleteError(missingCount);
  const finalItems = items.map((item) => {
    const physicalQty = item.physicalQty!;
    return { ...item, physicalQty, difference: physicalQty - item.systemQty };
  });
  return {
    finalItems,
    adjustedItems: finalItems.filter((item) => item.difference !== 0),
  };
}
