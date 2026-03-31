import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const warehouses = [
    { name: "Kediri", city: "Kediri" },
    { name: "Bogor", city: "Bogor" },
    { name: "Depok", city: "Depok" },
  ];

  for (const wh of warehouses) {
    await prisma.warehouse.upsert({
      where: { name: wh.name },
      update: {},
      create: wh,
    });
  }

  console.log("✓ 3 warehouses seeded (Kediri, Bogor, Depok)");

  const hashedPassword = await hash("admin123", 12);
  await prisma.user.upsert({
    where: { email: "admin@inventory.app" },
    update: {},
    create: {
      name: "Admin",
      email: "admin@inventory.app",
      hashedPassword,
    },
  });

  console.log("✓ Demo user seeded (admin@inventory.app / admin123)");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
