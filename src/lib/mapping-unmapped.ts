export type UnmappedUrgency = "active" | "stale" | "junk";

export const STALE_UNMAPPED_DAYS = 14;
const DAY_MS = 86_400_000;

const ADDRESS_OR_NOISE_RE =
  /\b(jl\.?|jalan|rt\.?\s*\d|rw\.?\s*\d|desa|kel\.?|kelurahan|kec\.?|kecamatan|kab\.?|kabupaten|provinsi)\b/i;

export function normalizeMappingKey(value: string): string {
  return value.trim().toLocaleLowerCase("id-ID");
}

/**
 * Deteksi cepat nama item yang kemungkinan besar salah kolom CSV / bukan nama barang.
 */
export function isSuspectedJunkItemName(itemName: string): boolean {
  const trimmed = itemName.trim();
  if (!trimmed) return true;
  if (trimmed.length > 100) return true;
  const alnumCount = (trimmed.match(/[a-z0-9]/gi) ?? []).length;
  if (alnumCount < 2) return true;
  return ADDRESS_OR_NOISE_RE.test(trimmed);
}

export function classifyUnmappedUrgency(input: {
  itemName: string;
  lastSeen?: Date | string | null;
  pendingRows?: number;
  now?: Date;
}): UnmappedUrgency {
  if (isSuspectedJunkItemName(input.itemName)) return "junk";
  if ((input.pendingRows ?? 0) > 0) return "active";

  if (input.lastSeen) {
    const parsed = input.lastSeen instanceof Date ? input.lastSeen : new Date(input.lastSeen);
    const nowMs = (input.now ?? new Date()).getTime();
    if (!Number.isNaN(parsed.getTime()) && nowMs - parsed.getTime() <= STALE_UNMAPPED_DAYS * DAY_MS) {
      return "active";
    }
  }
  return "stale";
}

function urgencyRank(row: { urgency: UnmappedUrgency; pendingRows: number }): number {
  if (row.urgency === "active") return row.pendingRows > 0 ? 0 : 1;
  if (row.urgency === "stale") return 2;
  return 3;
}

export function sortUnmappedByUrgency<
  T extends {
    urgency: UnmappedUrgency;
    pendingRows: number;
    lastSeen?: Date | string | null;
    sortLabel: string;
  },
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const rankDiff = urgencyRank(a) - urgencyRank(b);
    if (rankDiff !== 0) return rankDiff;

    const aTime = a.lastSeen ? new Date(a.lastSeen).getTime() : 0;
    const bTime = b.lastSeen ? new Date(b.lastSeen).getTime() : 0;
    const safeATime = Number.isNaN(aTime) ? 0 : aTime;
    const safeBTime = Number.isNaN(bTime) ? 0 : bTime;
    if (safeBTime !== safeATime) return safeBTime - safeATime;

    return a.sortLabel.localeCompare(b.sortLabel, "id-ID");
  });
}
