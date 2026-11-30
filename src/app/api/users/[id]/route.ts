import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { isEffectiveOwner, isSuperAdmin, isWarehouseScopedRole, OWNER_ROLE_KEY, userFeatureMode } from "@/lib/roles";
import { userUpdateSchema } from "@/lib/validators";

const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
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

  const finalRole = p.role ?? target.role;
  const finalActive = p.isActive ?? target.isActive;
  const finalWarehouse = p.warehouseId !== undefined ? p.warehouseId : target.warehouseId;

  // Guard: gak bisa nonaktifin diri sendiri
  if (id === access.userId && p.isActive === false) {
    return NextResponse.json({ error: "Tidak bisa menonaktifkan akun sendiri" }, { status: 400 });
  }

  // Guard: lindungi OWNER aktif terakhir (gak bisa dinonaktif / diturunkan)
  const willLoseOwner = isEffectiveOwner(target.roleKey, target.role) && target.isActive && (finalActive === false || finalRole !== OWNER_ROLE_KEY);
  if (willLoseOwner) {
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

  // Guard: role gudang wajib punya gudang
  if (isWarehouseScopedRole(finalRole) && !finalWarehouse) {
    return NextResponse.json({ error: "Staff Gudang / Staff Packing wajib punya gudang" }, { status: 400 });
  }

  const data: Prisma.UserUncheckedUpdateInput = {};
  if (p.name !== undefined) data.name = p.name;
  if (p.email !== undefined) data.email = p.email;
  if (p.role !== undefined) {
    data.role = p.role;
    data.roleKey = p.role;
  }
  if (p.warehouseId !== undefined) data.warehouseId = p.warehouseId;
  if (p.allowedFeatures !== undefined) data.allowedFeatures = p.allowedFeatures;
  if (p.isActive !== undefined) data.isActive = p.isActive;
  if (p.password) {
    data.hashedPassword = await hash(p.password, 10); // kosong = tidak diubah
  }
  if (!isWarehouseScopedRole(finalRole)) {
    data.warehouseId = null;
  }
  if (userFeatureMode(finalRole) !== "editable") {
    data.allowedFeatures = [];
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
