/**
 * Untuk tiap resi yang punya 2+ ReturnLog, hapus yang scan-nya KEDUA dan setelahnya
 * (urutan by createdAt ASC). Sisakan cuma scan pertama. TIDAK rollback stok
 * (sesuai instruksi user — opname kemarin sudah benerin angka fisik).
 *
 * Run: npx tsx --env-file=.env.local scripts/delete-second-scan.ts [--confirm]
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const confirm = process.argv.includes("--confirm");

  // Cari resi yang punya >1 ReturnLog
  const dupResi = await prisma.$queryRawUnsafe<{ resi: string }[]>(`
    SELECT "resi" FROM "ReturnLog"
    GROUP BY "resi" HAVING COUNT(*) > 1
  `);
  const resiList = dupResi.map((r) => r.resi);
  console.log(`\nResi dengan duplikat ReturnLog: ${resiList.length}`);
  if (resiList.length === 0) {
    await prisma.$disconnect();
    return;
  }

  const allLogs = await prisma.returnLog.findMany({
    where: { resi: { in: resiList } },
    select: { id: true, resi: true, createdAt: true, condition: true },
    orderBy: [{ resi: "asc" }, { createdAt: "asc" }],
  });

  // Group by resi, sisain yang ke-1, mark ke-2 dst untuk dihapus
  const byResi = new Map<string, typeof allLogs>();
  for (const l of allLogs) {
    const arr = byResi.get(l.resi) ?? [];
    arr.push(l);
    byResi.set(l.resi, arr);
  }
  const toDelete: { id: string; resi: string; createdAt: Date }[] = [];
  for (const [, logs] of byResi) {
    for (let i = 1; i < logs.length; i++) toDelete.push(logs[i]);
  }

  console.log(`Akan hapus: ${toDelete.length} ReturnLog (scan kedua dst)\n`);
  for (const d of toDelete) {
    console.log(`  ${d.resi}  scan_at=${d.createdAt.toISOString().slice(0, 19).replace("T", " ")}  id=${d.id}`);
  }

  if (!confirm) {
    console.log(`\n[DRY RUN] Tambahkan --confirm untuk eksekusi.`);
    await prisma.$disconnect();
    return;
  }

  console.log(`\n[EXECUTE] Deleting…`);
  const res = await prisma.returnLog.deleteMany({
    where: { id: { in: toDelete.map((d) => d.id) } },
  });
  console.log(`✓ Deleted ${res.count} ReturnLog (cascade ke ReturnLogItem). Stok TIDAK disentuh.`);

  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
