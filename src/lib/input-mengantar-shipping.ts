export type MengantarResiCandidate = {
  scalevOrderId: string;
  resi?: string | null;
};

/** Satu-satunya gerbang order yang boleh ditandai shipped di Scalev: resi Mengantar ada. */
export function scalevOrderIdsEligibleForShipped(rows: MengantarResiCandidate[]): string[] {
  return [...new Set(
    rows
      .filter((row) => Boolean(row.resi?.trim()))
      .map((row) => row.scalevOrderId.trim())
      .filter(Boolean),
  )];
}
