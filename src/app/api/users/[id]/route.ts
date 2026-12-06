import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { isBosbotSsoEnabled } from "@/lib/bosbot-sso";
import { isSuperAdmin, OWNER_ROLE_KEY } from "@/lib/roles";
import { invalidateTokenUserCache } from "@/lib/token-user-cache";
import { planUserUpdate, storedRoleKey } from "@/lib/user-admin-patch";
import { userUpdateSchema } from "@/lib/validators";

const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  roleKey: true,
  warehouseId: true,
  warehouse: { select: { id: true, name: true } },
  isActive: true,
  allowedFeatures: true,
  createdAt: true,
} as const;

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSuperAdmin(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await params;
  const body = await request.json();
  const parsed = userUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Data tidak valid" }, { status: 400 });
  }
  const p = parsed.data;
  if (p.email !== undefined) {
    p.email = p.email.trim().toLowerCase();
  }

  const target = await prisma.user.findUnique({
    where: { id },
    select: { role: true, roleKey: true, isActive: true, warehouseId: true, name: true, email: true },
  });
  if (!target) return NextResponse.json({ error: "User tidak ditemukan" }, { status: 404 });

  const currentKey = storedRoleKey(target);
  const currentRoleDef = await prisma.roleDefinition.findUnique({
    where: { key: currentKey },
    select: { assignableFromHq: true },
  });
  const ssoInternalUser = isBosbotSsoEnabled() && currentRoleDef?.assignableFromHq !== false;
  if (ssoInternalUser) {
    const editsProtectedField =
      (p.role !== undefined && p.role !== currentKey)
      || (p.name !== undefined && p.name.trim() !== target.name)
      || (p.email !== undefined && p.email !== target.email.trim().toLowerCase())
      || (p.isActive !== undefined && p.isActive !== target.isActive)
      || p.allowedFeatures !== undefined
      || Boolean(p.password);
    if (editsProtectedField) {
      return NextResponse.json(
        { error: "Nama, email, peran, fitur, status, dan password akun internal dikelola di Bosbot HQ. Di Stokin hanya gudang yang dapat diatur." },
        { status: 400 },
      );
    }
    p.name = undefined;
    p.email = undefined;
    p.role = undefined;
    p.isActive = undefined;
    p.allowedFeatures = undefined;
    p.password = undefined;
  }

  const nextKey = p.role ?? currentKey;
  const roleDef = await prisma.roleDefinition.findUnique({
    where: { key: nextKey },
    select: { key: true, active: true, warehouseScoped: true, assignableFromHq: true },
  });
  if (isBosbotSsoEnabled() && !ssoInternalUser && p.role !== undefined && roleDef?.assignableFromHq !== false) {
    return NextResponse.json(
      { error: "Peran internal dikelola di Bosbot HQ dan tidak dapat diberikan ke akun mitra eksternal di Stokin" },
      { status: 400 },
    );
  }
  const plan = planUserUpdate(target, p, roleDef);

  // Guard: gak bisa nonaktifin diri sendiri
  if (id === access.userId && p.isActive === false) {
    return NextResponse.json({ error: "Tidak bisa menonaktifkan akun sendiri" }, { status: 400 });
  }

  // Guard: lindungi OWNER aktif terakhir (gak bisa dinonaktif / diturunkan)
  if (plan.willLoseOwner) {
    const activeOwners = await prisma.user.count({
      where: {
        isActive: true,
        OR: [
          { roleKey: OWNER_ROLE_KEY },
          { roleKey: null, role: OWNER_ROLE_KEY },
        ],
      },
    });
    if (activeOwners <= 1) {
      return NextResponse.json({ error: "Tidak bisa menonaktifkan/menurunkan OWNER terakhir" }, { status: 400 });
    }
  }

  if (plan.invalidRole) {
    return NextResponse.json({ error: "Peran tidak aktif atau tidak ada" }, { status: 400 });
  }
  if (plan.missingWarehouse) {
    return NextResponse.json({ error: "Peran yang terikat gudang wajib punya gudang" }, { status: 400 });
  }

  const data: Prisma.UserUncheckedUpdateInput = { ...plan.data };
  if (p.password) {
    data.hashedPassword = await hash(p.password, 10); // kosong = tidak diubah
  }

  try {
    const user = await prisma.user.update({ where: { id }, data, select: userSelect });
    invalidateTokenUserCache(id);
    return NextResponse.json(user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "Email sudah dipakai" }, { status: 409 });
    }
    console.error("Update user error:", error);
    return NextResponse.json({ error: "Gagal update user" }, { status: 500 });
  }
}
