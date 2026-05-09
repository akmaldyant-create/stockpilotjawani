import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  // Range UTC: May 8 = 2026-05-08T00:00 UTC s/d 2026-05-09T00:00 UTC
  const utcStart = new Date("2026-05-08T00:00:00.000Z");
  const utcEnd = new Date("2026-05-09T00:00:00.000Z");

  // Range WIB: May 8 WIB = 2026-05-07T17:00 UTC s/d 2026-05-08T17:00 UTC
  const wibStart = new Date("2026-05-07T17:00:00.000Z");
  const wibEnd = new Date("2026-05-08T17:00:00.000Z");

  const [byUtc, byWib, all, syncedToday] = await Promise.all([
    prisma.pendingReturn.count({
      where: { receivedAt: null, arrivedAt: { gte: utcStart, lt: utcEnd } },
    }),
    prisma.pendingReturn.count({
      where: { receivedAt: null, arrivedAt: { gte: wibStart, lt: wibEnd } },
    }),
    prisma.pendingReturn.findMany({
      where: { receivedAt: null },
      select: { resi: true, arrivedAt: true, syncedAt: true },
      orderBy: { arrivedAt: "desc" },
      take: 10,
    }),
    prisma.pendingReturn.count({
      where: { receivedAt: null, syncedAt: { gte: new Date("2026-05-08T00:00:00Z") } },
    }),
  ]);

  console.log(`\nPendingReturn (receivedAt=null):`);
  console.log(`  arrivedAt jatuh di UTC range 2026-05-08: ${byUtc}`);
  console.log(`  arrivedAt jatuh di WIB range 2026-05-08: ${byWib}`);
  console.log(`  syncedAt sejak 2026-05-08T00 UTC: ${syncedToday}`);
  console.log(`\n10 row paling baru by arrivedAt:`);
  for (const r of all) {
    const wib = new Date(r.arrivedAt!.getTime() + 7 * 3600 * 1000);
    console.log(`  ${r.resi}  arrived(UTC)=${r.arrivedAt!.toISOString().slice(0, 16)}  arrived(WIB)=${wib.toISOString().slice(0, 16)}  syncedAt=${r.syncedAt.toISOString().slice(0, 16)}`);
  }

  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
