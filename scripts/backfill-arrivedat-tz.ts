/**
 * Backfill timezone fix: geser arrivedAt PendingReturn -7 jam.
 *
 * Sebelumnya sync menyimpan lastStatusChange dari API (yang ditag Z padahal WIB)
 * sebagai UTC. Setelah fix, semua hasil sync baru sudah di-shift -7h. Tapi 613 row
 * lama masih punya nilai yang salah +7h. Script ini geser semua row.
 *
 * NOT IDEMPOTENT — kalau dijalankan 2x, akan geser 2x. Pastikan jalankan sekali.
 *
 * Run preview:  npx tsx --env-file=.env.local scripts/backfill-arrivedat-tz.ts
 * Run execute:  npx tsx --env-file=.env.local scripts/backfill-arrivedat-tz.ts --confirm
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const SHIFT_MS = 7 * 3600 * 1000;

async function main() {
  const confirm = process.argv.includes("--confirm");

  // Hanya target row yang punya arrivedAt non-null
  const rows = await prisma.pendingReturn.findMany({
    where: { arrivedAt: { not: null } },
    select: { id: true, resi: true, arrivedAt: true, receivedAt: true },
  });
  console.log(`\nTotal PendingReturn dengan arrivedAt: ${rows.length}`);
  console.log(`Akan digeser: -7 jam`);
  console.log(`Sample (5 row pertama):\n`);
  for (const r of rows.slice(0, 5)) {
    const before = r.arrivedAt!.toISOString();
    const after = new Date(r.arrivedAt!.getTime() - SHIFT_MS).toISOString();
    console.log(`  ${r.resi}: ${before} -> ${after}`);
  }

  if (!confirm) {
    console.log(`\n[DRY RUN] Tambah --confirm untuk eksekusi.`);
    await prisma.$disconnect();
    return;
  }

  console.log(`\n[EXECUTE] Updating ${rows.length} row…`);
  const CHUNK = 50;
  let processed = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    await Promise.all(
      chunk.map((r) =>
        prisma.pendingReturn.update({
          where: { id: r.id },
          data: { arrivedAt: new Date(r.arrivedAt!.getTime() - SHIFT_MS) },
        })
      )
    );
    processed += chunk.length;
    if (processed % 200 === 0 || processed === rows.length) {
      console.log(`  ${processed}/${rows.length}…`);
    }
  }
  console.log(`✓ Updated ${processed} row.`);

  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  prisma.$disconnect();
  process.exit(1);
});
