import { prisma } from "../src/lib/prisma";

async function main() {
  // Cek raw: berapa rows tiap channel tiap tanggal sekitar 14 Mei
  const all = await prisma.$queryRaw<{ date: Date; channel: string; cnt: bigint; total: bigint }[]>`
    SELECT date, channel, COUNT(*) as cnt, SUM(quantity) as total
    FROM "DailySales"
    WHERE date BETWEEN '2026-05-10' AND '2026-05-16'
    GROUP BY date, channel
    ORDER BY date ASC, channel ASC
  `;
  console.log("10-16 Mei distribution:");
  for (const r of all) {
    console.log(`  ${r.date.toISOString().slice(0, 10)}  ${r.channel.padEnd(10)}  rows=${String(r.cnt).padStart(4)}  qty=${r.total}`);
  }

  // Cek createdAt distribution per tanggal — apakah ada rows yang baru dibuat tapi tag tanggal lama?
  const newRows = await prisma.$queryRaw<{ date: Date; channel: string; cnt: bigint }[]>`
    SELECT date, channel, COUNT(*) as cnt
    FROM "DailySales"
    WHERE "createdAt" > NOW() - INTERVAL '2 hours'
    GROUP BY date, channel
    ORDER BY date ASC
  `;
  console.log("\nRows created in last 2 hours (by stored date):");
  for (const r of newRows) {
    console.log(`  ${r.date.toISOString().slice(0, 10)}  ${r.channel.padEnd(10)}  cnt=${r.cnt}`);
  }
}

main().catch(console.error).finally(() => prisma.$disconnect());
