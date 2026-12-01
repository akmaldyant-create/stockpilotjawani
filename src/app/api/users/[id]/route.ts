import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { isSuperAdmin, OWNER_ROLE_KEY } from "@/lib/roles";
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

  const target = await prisma.user.findUnique({
    where: { id },
    select: { role: true, roleKey: true, isActive: true, warehouseId: true },
  });
  if (!target) return NextResponse.json({ error: "User tidak ditemukan" }, { status: 404 });

  const nextKey = p.role ?? storedRoleKey(target);
  const roleDef = await prisma.roleDefinition.findUnique({
    where: { key: nextKey },
    select: { key: true, active: true, warehouseScoped: true },
  });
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
    return NextResponse.json(user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "Email sudah dipakai" }, { status: 409 });
    }
    console.error("Update user error:", error);
    return NextResponse.json({ error: "Gagal update user" }, { status: 500 });
  }
}
