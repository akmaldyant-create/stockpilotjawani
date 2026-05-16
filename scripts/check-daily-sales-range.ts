// Usage: npx tsx scripts/check-daily-sales-range.ts FROM TO
import { prisma } from "../src/lib/prisma";

async function main() {
  const from = process.argv[2] ?? "2026-05-02";
  const to = process.argv[3] ?? "2026-05-13";
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const fromDate = new Date(Date.UTC(fy, fm - 1, fd));
  const toDate = new Date(Date.UTC(ty, tm - 1, td, 23, 59, 59, 999));

  const rows = await prisma.$queryRaw<Array<{ date: Date; channel: string; rows: bigint; qty: bigint }>>`
    SELECT date, channel, COUNT(*) as rows, COALESCE(SUM(quantity), 0) as qty
    FROM "DailySales"
    WHERE date >= ${fromDate} AND date <= ${toDate}
    GROUP BY date, channel
    ORDER BY date ASC, channel ASC
  `;

  console.log(`DailySales ${from} → ${to}:\n`);
  console.log("Date".padEnd(12) + "Channel".padEnd(12) + "Rows".padStart(8) + "Qty".padStart(8));
  for (const r of rows) {
    console.log(
      r.date.toISOString().slice(0, 10).padEnd(12) +
      r.channel.padEnd(12) +
      String(r.rows).padStart(8) +
      String(r.qty).padStart(8)
    );
  }

  // Check pending
  const pending = await prisma.$queryRaw<Array<{ date: Date; cnt: bigint }>>`
    SELECT "orderDate" as date, COUNT(*) as cnt
    FROM "PendingScalevSale"
    WHERE "orderDate" >= ${fromDate} AND "orderDate" <= ${toDate}
    GROUP BY "orderDate"
    ORDER BY "orderDate" ASC
  `;
  console.log(`\nPending unmapped:`);
  for (const p of pending) {
    console.log(`  ${p.date.toISOString().slice(0, 10)}  ${p.cnt}`);
  }
}
main().catch(console.error).finally(() => prisma.$disconnect());
