/**
 * Seed 2 akun WAREHOUSE_STAFF (Depok & Bogor).
 *
 * Run: npx tsx scripts/seed-warehouse-staff.ts
 *
 * Idempotent: kalau email udah ada, skip (cetak warning). Kalau warehouse belum
 * ada (perlu Kediri/Depok/Bogor seed dulu), exit dengan error.
 *
 * Password: pakai env STAFF_PASSWORD_DEPOK / STAFF_PASSWORD_BOGOR kalau diset.
 * Kalau ga diset, generate random 12 char dan print ke console.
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

const STAFF = [
  {
    email: "depok@stockpilot.my.id",
    name: "Admin Gudang Depok",
    warehouseName: "Depok",
    envKey: "STAFF_PASSWORD_DEPOK",
  },
  {
    email: "bogor@stockpilot.my.id",
    name: "Admin Gudang Bogor",
    warehouseName: "Bogor",
    envKey: "STAFF_PASSWORD_BOGOR",
  },
];

async function main() {
  const created: { email: string; password: string }[] = [];

  for (const s of STAFF) {
    const existing = await prisma.user.findUnique({ where: { email: s.email } });
    if (existing) {
      console.log(`⚠️  ${s.email} sudah ada — skip (role saat ini: ${existing.role})`);
      continue;
    }

    const wh = await prisma.warehouse.findUnique({ where: { name: s.warehouseName } });
    if (!wh) {
      console.error(`❌ Warehouse "${s.warehouseName}" tidak ditemukan di DB. Bikin dulu.`);
      process.exit(1);
    }

    const password = process.env[s.envKey] ?? genPassword();
    const hashedPassword = await hash(password, 10);

    await prisma.user.create({
      data: {
        email: s.email,
        name: s.name,
        hashedPassword,
        role: "WAREHOUSE_STAFF",
        warehouseId: wh.id,
      },
    });

    created.push({ email: s.email, password });
    console.log(`✅ Akun dibuat: ${s.email} → ${s.warehouseName}`);
  }

  if (created.length > 0) {
    console.log("\n=== KREDENSIAL (catat & share aman) ===");
    for (const c of created) {
      console.log(`  ${c.email}  →  ${c.password}`);
    }
    console.log("=========================================\n");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
