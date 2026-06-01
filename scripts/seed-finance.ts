/**
 * Seed 1 akun FINANCE (global, tanpa warehouse).
 *
 * Run: npx tsx scripts/seed-finance.ts
 *
 * Idempotent: kalau email udah ada, skip (cetak warning).
 * Password: pakai env FINANCE_PASSWORD kalau diset, kalau ga generate random.
 */
import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { randomBytes } from "node:crypto";

const prisma = new PrismaClient();

function genPassword(len = 12): string {
  return randomBytes(len)
    .toString("base64")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, len);
}

const FINANCE = {
  email: "finance@stockpilot.my.id",
  name: "Finance",
  envKey: "FINANCE_PASSWORD",
};

async function main() {
  const existing = await prisma.user.findUnique({ where: { email: FINANCE.email } });
  if (existing) {
    console.log(`⚠️  ${FINANCE.email} sudah ada — skip (role saat ini: ${existing.role})`);
    return;
  }

  const password = process.env[FINANCE.envKey] ?? genPassword();
  const hashedPassword = await hash(password, 10);

  await prisma.user.create({
    data: {
      email: FINANCE.email,
      name: FINANCE.name,
      hashedPassword,
      role: "FINANCE",
      warehouseId: null,
    },
  });

  console.log(`✅ Akun dibuat: ${FINANCE.email} (FINANCE)`);
  console.log("\n=== KREDENSIAL (catat & share aman) ===");
  console.log(`  ${FINANCE.email}  →  ${password}`);
  console.log("=========================================\n");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
