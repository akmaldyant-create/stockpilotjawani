const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function extractCalendarDate(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  const match = value.match(ISO_DATE_PREFIX_RE);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Ambil rentang tanggal minimum–maksimum (`YYYY-MM-DD`) dari baris export Excel Shopee
 * memakai kolom `Waktu Pesanan Dibuat` (fallback `Waktu Pembayaran Dilakukan`).
 */
export function detectShopeeDateRange(
  rows: readonly Record<string, string>[],
): { dateFrom: string; dateTo: string } | null {
  let minDate: string | null = null;
  let maxDate: string | null = null;

  for (const row of rows) {
    const candidate =
      extractCalendarDate(row["Waktu Pesanan Dibuat"]) ??
      extractCalendarDate(row["Waktu Pembayaran Dilakukan"]);
    if (!candidate) continue;

    if (!minDate || candidate < minDate) minDate = candidate;
    if (!maxDate || candidate > maxDate) maxDate = candidate;
  }

  if (!minDate || !maxDate) return null;
  return { dateFrom: minDate, dateTo: maxDate };
}
