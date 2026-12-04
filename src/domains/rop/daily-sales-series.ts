const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface DailySalesPoint {
  date: string;
  quantity: number;
}

export interface RawDailySaleRow {
  date: Date | string;
  quantity: number;
}

function toUtcDateKey(date: Date | string): string | null {
  if (typeof date === "string") {
    const trimmed = date.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10);
  }
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Menyusun deret penjualan harian berurutan (terlama -> terbaru) selama `days` hari selesai
 * sebelum `todayWibMidnightUtc` (daysAgo = days .. 1), mengisi 0 pada hari tanpa transaksi
 * dan menggabungkan penjualan lintas channel di tanggal yang sama.
 */
export function buildDailySalesSeries(
  rows: ReadonlyArray<RawDailySaleRow>,
  todayWibMidnightUtc: Date,
  days = 30,
): DailySalesPoint[] {
  const safeDays = Math.max(1, Math.floor(days));
  const todayUtcMs = Date.UTC(
    todayWibMidnightUtc.getUTCFullYear(),
    todayWibMidnightUtc.getUTCMonth(),
    todayWibMidnightUtc.getUTCDate(),
  );

  const qtyByDate = new Map<string, number>();
  for (const row of rows) {
    if (!Number.isFinite(row.quantity) || row.quantity <= 0) continue;
    const key = toUtcDateKey(row.date);
    if (!key) continue;
    qtyByDate.set(key, (qtyByDate.get(key) ?? 0) + row.quantity);
  }

  const series: DailySalesPoint[] = [];
  for (let daysAgo = safeDays; daysAgo >= 1; daysAgo--) {
    const key = new Date(todayUtcMs - daysAgo * MS_PER_DAY).toISOString().slice(0, 10);
    series.push({
      date: key,
      quantity: qtyByDate.get(key) ?? 0,
    });
  }

  return series;
}
