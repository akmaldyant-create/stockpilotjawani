import { randomBytes } from "node:crypto";
import { hash } from "bcryptjs";
import { fetchHqAppMembers, isBosbotHqConfigured } from "@/lib/bosbot-hq-client";
import { isLegacyRoleKey } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { enumRoleForKey, isEffectiveOwner } from "@/lib/roles";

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

  for (const member of res.members) {
    const email = member.email.trim().toLowerCase();
    const roleKey = member.role.trim();
    if (!email || !roleKey) continue;

    const roleDef = roleMap.get(roleKey);
    const allowedFromHq = roleDef
      ? roleDef.active && roleDef.assignableFromHq
      : isLegacyRoleKey(roleKey);
    if (!allowedFromHq) continue;

    hqEmails.add(email);
    const displayName = member.name.trim() || email.split("@")[0] || email;
    const enumRole = enumRoleForKey(roleKey);
    const existing = userByEmail.get(email);

    if (existing) {
      const currentKey = existing.roleKey?.trim() || existing.role;
      if (
        existing.name !== displayName
        || currentKey !== roleKey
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
      }
      continue;
    }

    const placeholderHash = await hash(randomBytes(32).toString("base64url"), 10);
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
    }
  }

  return { synced: true };
}
