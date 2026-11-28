import { prisma } from "@/lib/prisma";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Format a Date into YYYY-MM-DD in Asia/Jakarta (WIB, UTC+7). */
export function toWibDateString(date: Date): string {
  return new Date(date.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

function shiftDateString(dateStr: string, deltaDays: number): string {
  const base = new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
  return new Date(base.getTime() + deltaDays * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Compute missing YYYY-MM-DD dates over the last `lookbackDays` completed days
 * (excluding `today`), ordered from oldest to newest.
 */
export function computeMissingSalesDates(
  presentDates: Iterable<string>,
  today: string | Date,
  lookbackDays = 14
): string[] {
  if (lookbackDays <= 0) return [];
  const todayStr = typeof today === "string" ? today.slice(0, 10) : toWibDateString(today);
  const presentSet = new Set(Array.from(presentDates, (d) => d.slice(0, 10)));
  const missing: string[] = [];

  for (let i = lookbackDays; i >= 1; i--) {
    const candidate = shiftDateString(todayStr, -i);
    if (!presentSet.has(candidate)) {
      missing.push(candidate);
    }
  }
  return missing;
}

/** Query DailySales for distinct dates in the last `lookbackDays` completed WIB days. */
export async function loadMissingSalesDates(
  lookbackDays = 14,
  now = new Date()
): Promise<string[]> {
  if (lookbackDays <= 0) return [];
  const todayStr = toWibDateString(now);
  const startStr = shiftDateString(todayStr, -lookbackDays);
  const yesterdayStr = shiftDateString(todayStr, -1);

  const rows = await prisma.dailySales.findMany({
    where: {
      date: {
        gte: new Date(`${startStr}T00:00:00.000Z`),
        lte: new Date(`${yesterdayStr}T00:00:00.000Z`),
      },
    },
    select: { date: true },
    distinct: ["date"],
  });

  return computeMissingSalesDates(
    rows.map((row) => row.date.toISOString().slice(0, 10)),
    todayStr,
    lookbackDays
  );
}
