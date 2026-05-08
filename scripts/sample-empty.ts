import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const samples = await prisma.pendingReturn.findMany({
    where: { receivedAt: null, items: { none: {} } },
    select: { resi: true, rawItemName: true, syncedAt: true },
    take: 5,
    orderBy: { syncedAt: "desc" },
  });
  for (const s of samples) {
    const stripped = (s.rawItemName ?? "").replace(/\s*\(\d+\s*Pcs\)\s*$/i, "").trim();
    const matches = await prisma.scalevMapping.findMany({
      where: { itemName: { equals: stripped, mode: "insensitive" } },
      include: { product: { select: { sku: true } } },
    });
    console.log(`\n${s.resi} (sync: ${s.syncedAt.toISOString().slice(0, 10)})`);
    console.log(`  rawItemName: ${s.rawItemName}`);
    console.log(`  parsed name: "${stripped}"`);
    console.log(`  mapping match: ${matches.map((m) => `${m.product.sku}×${m.qtyPerOrder}`).join(", ") || "(NONE)"}`);
  }
  await prisma.$disconnect();
}
main();
