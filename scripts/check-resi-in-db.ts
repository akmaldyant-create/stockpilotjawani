import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const resiList = ["JO0323296410", "3067662600275169"];
  for (const resi of resiList) {
    const pending = await prisma.pendingReturn.findUnique({
      where: { resi },
      include: { warehouse: { select: { name: true } } },
    });
    const log = await prisma.returnLog.findUnique({ where: { resi } });
    console.log(`\n${resi}:`);
    console.log(`  PendingReturn: ${pending ? `EXISTS (gudang=${pending.warehouse.name}, syncedAt=${pending.syncedAt.toISOString()}, arrivedAt=${pending.arrivedAt?.toISOString()}, receivedAt=${pending.receivedAt?.toISOString() ?? "null"})` : "NOT FOUND"}`);
    console.log(`  ReturnLog: ${log ? `EXISTS (createdAt=${log.createdAt.toISOString()})` : "NOT FOUND"}`);
  }
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
