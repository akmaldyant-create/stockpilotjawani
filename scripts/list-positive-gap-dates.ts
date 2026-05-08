/**
 * List arrived_at (last update di Mengantar) untuk 35 resi gap positif.
 * Run: npx tsx --env-file=.env.local scripts/list-positive-gap-dates.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const pending = await prisma.pendingReturn.findMany({
    where: { receivedAt: null },
    select: { id: true, resi: true, arrivedAt: true },
  });
  const resiList = pending.map((p) => p.resi);
  const logs = await prisma.returnLog.findMany({
    where: { resi: { in: resiList } },
    select: { resi: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  const logByResi = new Map<string, Date>();
  for (const l of logs) if (!logByResi.has(l.resi)) logByResi.set(l.resi, l.createdAt);

  const positive = pending.filter((p) => {
    const log = logByResi.get(p.resi);
    return log && p.arrivedAt && p.arrivedAt.getTime() > log.getTime();
  });

  // Group by date (YYYY-MM-DD)
  const byDate = new Map<string, { resi: string; time: string }[]>();
  for (const p of positive) {
    const d = p.arrivedAt!.toISOString();
    const date = d.slice(0, 10);
    const time = d.slice(11, 16);
    const arr = byDate.get(date) ?? [];
    arr.push({ resi: p.resi, time });
    byDate.set(date, arr);
  }

  const sortedDates = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  console.log(`\nTotal gap-positif: ${positive.length}\n`);
  console.log("Breakdown by tanggal arrived_at di Mengantar:\n");
  for (const [date, items] of sortedDates) {
    console.log(`${date} : ${items.length} resi`);
    for (const it of items.sort((a, b) => a.time.localeCompare(b.time))) {
      console.log(`  ${it.time}  ${it.resi}`);
    }
    console.log();
  }

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
