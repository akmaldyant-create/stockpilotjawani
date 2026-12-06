import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import { fetchHqAppMembers, isBosbotHqConfigured } from "@/lib/bosbot-hq-client";
import { isLegacyRoleKey } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { enumRoleForKey, isEffectiveOwner } from "@/lib/roles";
import { invalidateTokenUserCache } from "@/lib/token-user-cache";

function isUniqueConstraintError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return true;
  }
  return Boolean(
    err && typeof err === "object" && "code" in err && (err as { code?: unknown }).code === "P2002",
  );
}

export type HqMemberSyncResult = {
  synced: boolean;
  error?: string;
};

/**
 * Sinkronkan daftar user aktif Stokin dari Bosbot HQ ke tabel User lokal
 * agar Owner bisa menetapkan gudang sebelum karyawan login pertama kali.
 */
export async function syncStokinUsersFromHq(actorUserId: string): Promise<HqMemberSyncResult> {
  if (!(await isBosbotHqConfigured())) {
    return { synced: false };
  }

  const res = await fetchHqAppMembers();
  if (!res.ok) {
    return { synced: false, error: res.error };
  }

  const [roles, existingUsers] = await Promise.all([
    prisma.roleDefinition.findMany({
      select: { key: true, active: true, assignableFromHq: true },
    }),
    prisma.user.findMany({
      select: { id: true, email: true, name: true, role: true, roleKey: true, isActive: true },
    }),
  ]);

  const roleMap = new Map(roles.map((r) => [r.key, r]));
  const userByEmail = new Map(existingUsers.map((u) => [u.email.trim().toLowerCase(), u]));
  const hqEmails = new Set<string>();

  let changed = false;

  for (const member of res.members) {
    const email = member.email.trim().toLowerCase();
    const roleKey = member.role.trim();
    if (!email) continue;

    const existing = userByEmail.get(email);
    const existingKey = existing ? (existing.roleKey?.trim() || existing.role) : "";
    const existingRoleDef = existingKey ? roleMap.get(existingKey) : undefined;
    const existingAssignable = existing
      ? (existingRoleDef ? existingRoleDef.assignableFromHq : isLegacyRoleKey(existingKey))
      : true;

    // Jangan sentuh akun mitra eksternal Stokin (misal GUDANG_LUAR / assignableFromHq=false)
    if (existing && !existingAssignable) continue;

    if (member.active === false) {
      if (existing && existing.isActive && existing.id !== actorUserId && !isEffectiveOwner(existing.roleKey, existing.role)) {
        await prisma.user.update({
          where: { id: existing.id },
          data: { isActive: false },
        });
        changed = true;
      }
      continue;
    }

    if (!roleKey) continue;

    const roleDef = roleMap.get(roleKey);
    const allowedFromHq = roleDef
      ? roleDef.active && roleDef.assignableFromHq
      : isLegacyRoleKey(roleKey);
    if (!allowedFromHq) continue;

    hqEmails.add(email);
    const displayName = member.name.trim() || email.split("@")[0] || email;
    const enumRole = enumRoleForKey(roleKey);

    if (existing) {
      if (
        existing.name !== displayName
        || existingKey !== roleKey
        || existing.role !== enumRole
        || !existing.isActive
      ) {
        await prisma.user.update({
          where: { id: existing.id },
          data: {
            name: displayName,
            role: enumRole,
            roleKey,
            isActive: true,
          },
        });
        changed = true;
      }
      continue;
    }

    const placeholderHash = await hash(randomBytes(32).toString("base64url"), 10);
    try {
      await prisma.user.create({
        data: {
          email,
          name: displayName,
          role: enumRole,
          roleKey,
          hashedPassword: placeholderHash,
          allowedFeatures: [],
          createdById: actorUserId,
          isActive: true,
          warehouseId: null,
        },
      });
      changed = true;
    } catch (err) {
      if (isUniqueConstraintError(err)) continue;
      throw err;
    }
  }

  if (hqEmails.size > 0) {
    for (const u of existingUsers) {
      const email = u.email.trim().toLowerCase();
      if (!u.isActive || u.id === actorUserId || hqEmails.has(email)) continue;
      if (isEffectiveOwner(u.roleKey, u.role)) continue;
      const key = u.roleKey?.trim() || u.role;
      const roleDef = roleMap.get(key);
      const assignable = roleDef ? roleDef.assignableFromHq : isLegacyRoleKey(key);
      if (!assignable) continue;
      await prisma.user.update({
        where: { id: u.id },
        data: { isActive: false },
      });
      changed = true;
    }
  }

  if (changed) invalidateTokenUserCache();
  return { synced: true };
}
