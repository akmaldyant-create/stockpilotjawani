// Usage: npx tsx scripts/validate-sales-date.ts YYYY-MM-DD
import { prisma } from "../src/lib/prisma";

async function main() {
  const dateArg = process.argv[2];
  if (!dateArg || !/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) {
    console.error("Usage: validate-sales-date.ts YYYY-MM-DD");
    process.exit(1);
  }
  const [y, m, d] = dateArg.split("-").map(Number);
  const targetDate = new Date(Date.UTC(y, m - 1, d));

  console.log(`=== DailySales ${dateArg} (channel: scalev) ===\n`);

  const count = await prisma.dailySales.count({
    where: { date: targetDate, channel: "scalev" },
  });
  const agg = await prisma.dailySales.aggregate({
    where: { date: targetDate, channel: "scalev" },
    _sum: { quantity: true },
  });
  console.log(`Total rows: ${count}`);
  console.log(`Total qty:  ${agg._sum.quantity}\n`);

  // Top 20 SKU by qty
  const top = await prisma.dailySales.findMany({
    where: { date: targetDate, channel: "scalev" },
    include: { product: { select: { sku: true, name: true, category: true } } },
    orderBy: { quantity: "desc" },
    take: 20,
  });
  console.log(`Top 20 SKU:`);
  console.log("SKU".padEnd(22) + "Qty".padStart(5) + "  Category".padEnd(16) + " Product");
  console.log("-".repeat(100));
  for (const r of top) {
    console.log(
      r.product.sku.padEnd(22) +
        String(r.quantity).padStart(5) +
        "  " +
        (r.product.category ?? "-").padEnd(16) +
        " " +
        r.product.name.slice(0, 50)
    );
  }

  // Breakdown by category
  console.log(`\nBreakdown by category:`);
  const rows = await prisma.dailySales.findMany({
    where: { date: targetDate, channel: "scalev" },
    include: { product: { select: { category: true } } },
  });
  const byCat = new Map<string, { rows: number; qty: number }>();
  for (const r of rows) {
    const cat = r.product.category ?? "(no category)";
    const ex = byCat.get(cat) ?? { rows: 0, qty: 0 };
    ex.rows++;
    ex.qty += r.quantity;
    byCat.set(cat, ex);
  }
  for (const [cat, stats] of [...byCat.entries()].sort((a, b) => b[1].qty - a[1].qty)) {
    console.log(`  ${cat.padEnd(20)}  rows=${String(stats.rows).padStart(4)}  qty=${stats.qty}`);
  }

  // Pending check
  const pending = await prisma.pendingScalevSale.count({
    where: { orderDate: targetDate },
  });
  console.log(`\nPending unmapped: ${pending}`);
}

main().catch(console.error).finally(() => prisma.$disconnect());
