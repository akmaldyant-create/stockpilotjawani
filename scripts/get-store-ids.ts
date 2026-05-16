import { prisma } from "../src/lib/prisma";
async function main() {
  const stores = await prisma.scalevStore.findMany({ select: { scalevStoreId: true, name: true } });
  for (const s of stores) console.log(`  ${s.scalevStoreId}  ${s.name}`);
}
main().finally(() => prisma.$disconnect());
