/**
 * Seed 1 akun HEAD_ADVERTISER (global, tanpa warehouse).
 *
 * Run: npx tsx scripts/seed-head-advertiser.ts
 *
 * Idempotent: kalau email udah ada, skip (cetak warning).
 * Password: pakai env HEAD_ADVERTISER_PASSWORD kalau diset, kalau ga generate random.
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

const HEAD_ADVERTISER = {
  email: "advertiser@stockpilot.my.id",
  name: "Head Advertiser",
  envKey: "HEAD_ADVERTISER_PASSWORD",
};

async function main() {
  const existing = await prisma.user.findUnique({ where: { email: HEAD_ADVERTISER.email } });
  if (existing) {
    console.log(`⚠️  ${HEAD_ADVERTISER.email} sudah ada — skip (role saat ini: ${existing.role})`);
    return;
  }

  const password = process.env[HEAD_ADVERTISER.envKey] ?? genPassword();
  const hashedPassword = await hash(password, 10);

  await prisma.user.create({
    data: {
      email: HEAD_ADVERTISER.email,
      name: HEAD_ADVERTISER.name,
      hashedPassword,
      role: "HEAD_ADVERTISER",
      warehouseId: null,
    },
  });

  console.log(`✅ Akun dibuat: ${HEAD_ADVERTISER.email} (HEAD_ADVERTISER)`);
  console.log("\n=== KREDENSIAL (catat & share aman) ===");
  console.log(`  ${HEAD_ADVERTISER.email}  →  ${password}`);
  console.log("=========================================\n");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
