export const MENGANTAR_CLAIM_STATUS_LABELS: Record<string, string> = {
  statusPending: "Menunggu",
  statusChecking: "Sedang diperiksa",
  statusApproved: "Disetujui",
  statusDisapproved: "Ditolak",
  statusAppeal: "Banding",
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
