import { prisma } from "../src/lib/prisma";

async function main() {
  const targetDate = new Date(Date.UTC(2026, 4, 15));
  const rows = await prisma.pendingScalevSale.findMany({
    where: { orderDate: targetDate },
    select: { itemName: true, quantity: true, uploadedAt: true },
    orderBy: { uploadedAt: "asc" },
  });
  console.log(`Total pending 15 Mei: ${rows.length}\n`);

  const grouped = new Map<string, { qty: number; firstSeen: Date; count: number }>();
  for (const r of rows) {
    const ex = grouped.get(r.itemName) ?? { qty: 0, firstSeen: r.uploadedAt, count: 0 };
    ex.qty += r.quantity;
    ex.count++;
    if (r.uploadedAt < ex.firstSeen) ex.firstSeen = r.uploadedAt;
    grouped.set(r.itemName, ex);
  }

  console.log(`Unique unmapped names: ${grouped.size}\n`);
  console.log("itemName".padEnd(60) + "  count  qty  firstSeen");
  console.log("-".repeat(100));
  for (const [name, g] of [...grouped.entries()].sort((a, b) => b[1].qty - a[1].qty)) {
    console.log(
      name.slice(0, 58).padEnd(60) +
        "  " + String(g.count).padStart(5) +
        "  " + String(g.qty).padStart(3) +
        "  " + g.firstSeen.toISOString().slice(0, 19)
    );
  }

  console.log("\n=== Check mapping for these names (case-insensitive) ===");
  for (const name of grouped.keys()) {
    const found = await prisma.scalevMapping.findFirst({
      where: { itemName: { equals: name, mode: "insensitive" } },
      include: { product: { select: { sku: true } } },
    });
    if (found) console.log(`  MATCHED (??): ${name} → ${found.product.sku}`);
  }
}
main().catch(console.error).finally(() => prisma.$disconnect());
