/**
 * Cek semua sumber duplikat di page Riwayat Retur:
 *   1. ReturnLog dengan resi sama (>= 2 row)
 *   2. PendingReturn (receivedAt=null) yang resinya juga ada di ReturnLog
 *   3. PendingReturn (receivedAt=null) dengan resi sama (harusnya impossible krn @unique)
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  // 1. ReturnLog duplikat
  const dupLogs = await prisma.$queryRawUnsafe<{ resi: string; count: bigint }[]>(`
    SELECT "resi", COUNT(*)::bigint AS "count"
    FROM "ReturnLog"
    GROUP BY "resi"
    HAVING COUNT(*) > 1
    ORDER BY "count" DESC
    LIMIT 50
  `);
  console.log(`\n[1] ReturnLog dengan resi sama: ${dupLogs.length} resi`);
  for (const r of dupLogs.slice(0, 20)) {
    console.log(`  ${r.resi}  ${r.count} rows`);
  }
  if (dupLogs.length > 20) console.log(`  …+ ${dupLogs.length - 20} lagi`);

  // 2. ReturnLog + PendingReturn-pending (the original check)
  const pendingNull = await prisma.pendingReturn.findMany({
    where: { receivedAt: null },
    select: { resi: true },
  });
  const pendingResi = new Set(pendingNull.map((p) => p.resi));
  const logResi = await prisma.returnLog.findMany({
    where: { resi: { in: [...pendingResi] } },
    select: { resi: true },
  });
  const overlapResi = new Set<string>();
  for (const l of logResi) if (pendingResi.has(l.resi)) overlapResi.add(l.resi);
  console.log(`\n[2] PendingReturn(null) ∩ ReturnLog: ${overlapResi.size} resi`);

  // 3. PendingReturn duplikat (resi @unique → harusnya 0)
  const dupPendings = await prisma.$queryRawUnsafe<{ resi: string; count: bigint }[]>(`
    SELECT "resi", COUNT(*)::bigint AS "count"
    FROM "PendingReturn"
    GROUP BY "resi"
    HAVING COUNT(*) > 1
  `);
  console.log(`\n[3] PendingReturn dengan resi sama: ${dupPendings.length} (expected 0)`);

  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
