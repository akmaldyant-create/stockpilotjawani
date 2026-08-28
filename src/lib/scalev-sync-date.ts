export class ScalevSyncDateError extends Error {
  status = 400;

  constructor(message: string) {
    super(message);
    this.name = "ScalevSyncDateError";
  }
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export function wibDateString(now = new Date()): string {
  return new Date(now.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

export function wibYesterdayString(now = new Date()): string {
  return new Date(now.getTime() + WIB_OFFSET_MS - 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

function assertCalendarDate(value: string): void {
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    throw new ScalevSyncDateError("Tanggal sync tidak valid");
  }
}

/**
 * Tanggal target sync Scalev.
 * - null/kosong → kemarin WIB (cron)
 * - "today" → hari ini WIB
 * - YYYY-MM-DD → tanggal itu, ditolak jika masa depan atau bukan tanggal nyata
 */
export function resolveScalevSyncDate(
  dateParam: string | null,
  now = new Date(),
): {
  wibDateStr: string;
  startUtc: Date;
  endUtc: Date;
  targetDate: Date;
} {
  const todayWib = wibDateString(now);
  let wibDateStr: string;
  if (!dateParam) {
    wibDateStr = wibYesterdayString(now);
  } else if (dateParam === "today") {
    wibDateStr = todayWib;
  } else if (DATE_PATTERN.test(dateParam)) {
    assertCalendarDate(dateParam);
    if (dateParam > todayWib) {
      throw new ScalevSyncDateError("Tanggal sync tidak boleh di masa depan");
    }
    wibDateStr = dateParam;
  } else {
    throw new ScalevSyncDateError("Tanggal sync tidak valid");
  }

  const [year, month, day] = wibDateStr.split("-").map(Number);
  const startUtc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - WIB_OFFSET_MS);
  const endUtc = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - WIB_OFFSET_MS);
  const targetDate = new Date(Date.UTC(year, month - 1, day));
  return { wibDateStr, startUtc, endUtc, targetDate };
}
