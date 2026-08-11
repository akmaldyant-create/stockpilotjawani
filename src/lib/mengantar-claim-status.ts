export const MENGANTAR_CLAIM_STATUS_LABELS: Record<string, string> = {
  statusPending: "Menunggu",
  statusChecking: "Sedang diperiksa",
  statusApproved: "Disetujui",
  statusDisapproved: "Ditolak",
  statusAppeal: "Banding",
};

const MENGANTAR_CLAIM_STATUS_SORT_RANK: Record<string, number> = {
  statusPending: 1,
  statusChecking: 2,
  statusApproved: 3,
  statusDisapproved: 4,
  statusAppeal: 5,
};

/**
 * Mengantar mengirim null atau string kosong jika klaim belum diajukan.
 * Status baru yang belum kita kenal tetap disimpan agar tidak kehilangan informasi.
 */
export function normalizeMengantarClaimStatus(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized || null;
}

export function getMengantarClaimStatusLabel(value: unknown): string {
  const normalized = normalizeMengantarClaimStatus(value);
  if (!normalized) return "Belum diajukan";
  return MENGANTAR_CLAIM_STATUS_LABELS[normalized] ?? normalized;
}

/** Urutan proses klaim; null (belum diajukan) selalu menjadi tahap pertama. */
export function getMengantarClaimStatusSortRank(value: unknown): number {
  const normalized = normalizeMengantarClaimStatus(value);
  if (!normalized) return 0;
  return MENGANTAR_CLAIM_STATUS_SORT_RANK[normalized] ?? 6;
}
