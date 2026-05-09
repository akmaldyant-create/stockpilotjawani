import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const resi = process.argv[2] ?? "3572032600162320";

  const pendings = await prisma.pendingReturn.findMany({
    where: { resi },
    include: {
      warehouse: { select: { name: true } },
      items: { include: { product: { select: { sku: true } } } },
    },
  });
  const logs = await prisma.returnLog.findMany({
    where: { resi },
    include: {
      warehouse: { select: { name: true } },
      items: { include: { product: { select: { sku: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });

  console.log(`\n== ${resi} ==`);
  console.log(`\nReturnLog: ${logs.length} row`);
  for (const l of logs) {
    const items = l.items.map((i) => `${i.product.sku}×${i.quantity}`).join(", ");
    console.log(`  id=${l.id}  createdAt=${l.createdAt.toISOString()}  kondisi=${l.condition}  gudang=${l.warehouse.name}  items=${items}`);
  }

  console.log(`\nPendingReturn: ${pendings.length} row`);
  for (const p of pendings) {
    const items = p.items.map((i) => `${i.product.sku}×${i.quantity}`).join(", ");
    console.log(`  id=${p.id}  syncedAt=${p.syncedAt.toISOString()}  arrivedAt=${p.arrivedAt?.toISOString() ?? "null"}  receivedAt=${p.receivedAt?.toISOString() ?? "null"}  receivedReturnLogId=${p.receivedReturnLogId ?? "null"}  gudang=${p.warehouse.name}  items=${items}`);
    console.log(`    rawItemName=${p.rawItemName}`);
  }

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
