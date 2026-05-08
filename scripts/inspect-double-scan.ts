/**
 * Detail untuk resi yang ada 2 ReturnLog (double scan).
 * Run: npx tsx --env-file=.env.local scripts/inspect-double-scan.ts
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

function fmt(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

async function main() {
  const dupResi = ["JO0322766652", "JO0322302840", "3572062600149852", "IDE7000314954324"];
  const logs = await prisma.returnLog.findMany({
    where: { resi: { in: dupResi } },
    include: {
      items: { include: { product: { select: { sku: true } } } },
      warehouse: { select: { name: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  for (const resi of dupResi) {
    const matches = logs.filter((l) => l.resi === resi);
    console.log(`\n=== ${resi} (${matches.length} rows) ===`);
    for (const l of matches) {
      const items = l.items.map((i) => `${i.product.sku}×${i.quantity}`).join(", ");
      const gap = matches.length === 2 && l !== matches[0]
        ? `(${((l.createdAt.getTime() - matches[0].createdAt.getTime()) / 60000).toFixed(0)} menit setelah row pertama)`
        : "";
      console.log(`  scan_at: ${fmt(l.createdAt)}  ${gap}`);
      console.log(`    kondisi: ${l.condition}  | gudang: ${l.warehouse.name}  | packer: ${l.packedByName ?? "-"}`);
      console.log(`    items:   ${items || "(kosong)"}`);
      if (l.notes) console.log(`    notes:   ${l.notes}`);
    }
  }

  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
