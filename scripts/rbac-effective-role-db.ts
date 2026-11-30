/**
 * Bukti DB lokal: user lama roleKey NULL membaca izin dari katalog lewat peran enum.
 * Bukan bagian npm test. Butuh Postgres yang sudah menjalankan migrasi RBAC.
 *
 *   DATABASE_URL=postgresql://stokin@127.0.0.1:5432/stokin_rbac \
 *   DIRECT_URL=$DATABASE_URL \
 *   npx tsx scripts/rbac-effective-role-db.ts
 */
import { prisma } from "../src/lib/prisma";
import { loadUserForToken } from "../src/lib/auth";
import { resolveRoleGrant } from "../src/lib/permissions";

const EMAIL = "qc-rbac-effective@example.invalid";
const PROBE = "qc.probe";

async function main() {
  const existing = await prisma.user.findFirst({ where: { email: EMAIL }, select: { id: true } });
  if (existing) await prisma.user.delete({ where: { id: existing.id } });

  const user = await prisma.user.create({
    data: {
      name: "QC Peran Efektif",
      email: EMAIL,
      hashedPassword: "bukan-rahasia-dan-bukan-login",
      role: "OPS_ADMIN",
      roleKey: null,
      allowedFeatures: [],
    },
    select: { id: true, role: true, roleKey: true },
  });

  await prisma.rolePermission.deleteMany({
    where: { roleKey: "OPS_ADMIN", permission: "page.dashboard" },
  });
  await prisma.rolePermission.create({
    data: { roleKey: "OPS_ADMIN", permission: PROBE },
  });

  try {
    const loaded = await loadUserForToken(user.id);
    if (!loaded) throw new Error("user tidak terbaca");
    const grant = resolveRoleGrant({
      role: loaded.role,
      roleKey: loaded.roleKey,
      warehouseId: loaded.warehouseId,
      definition: loaded.definition,
    });
    const permissions = [...grant.permissions];
    if (loaded.roleKey !== null) throw new Error(`roleKey harus null, dapat ${loaded.roleKey}`);
    if (grant.roleKey !== "OPS_ADMIN") throw new Error(`peran efektif ${grant.roleKey}`);
    if (!permissions.includes(PROBE)) throw new Error("izin DB qc.probe tidak terbaca");
    if (permissions.includes("page.dashboard")) throw new Error("page.dashboard yang dihapus masih ada");
    console.log(JSON.stringify({
      ok: true,
      role: loaded.role,
      roleKey: loaded.roleKey,
      effective: grant.roleKey,
      hasProbe: true,
      hasDashboard: false,
      permissionCount: permissions.length,
    }));
  } finally {
    await prisma.rolePermission.deleteMany({ where: { roleKey: "OPS_ADMIN", permission: PROBE } });
    await prisma.rolePermission.createMany({
      data: [{ roleKey: "OPS_ADMIN", permission: "page.dashboard" }],
      skipDuplicates: true,
    });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
