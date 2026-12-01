import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { enumRoleForKey, isSuperAdmin, userFeatureMode } from "@/lib/roles";
import { userCreateSchema } from "@/lib/validators";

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

export async function GET() {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSuperAdmin(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const users = await prisma.user.findMany({
    select: userSelect,
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
  return NextResponse.json(users);
}

export async function POST(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSuperAdmin(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await request.json();
  const parsed = userCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Data tidak valid" }, { status: 400 });
  }
  const { name, email, password, role, warehouseId, allowedFeatures } = parsed.data;
  const roleDef = await prisma.roleDefinition.findUnique({
    where: { key: role },
    select: { active: true, warehouseScoped: true },
  });
  if (!roleDef?.active) {
    return NextResponse.json({ error: "Peran tidak aktif atau tidak ada" }, { status: 400 });
  }
  if (roleDef.warehouseScoped && !warehouseId) {
    return NextResponse.json({ error: "Peran yang terikat gudang wajib punya gudang" }, { status: 400 });
  }

  try {
    const user = await prisma.user.create({
      data: {
        name,
        email,
        hashedPassword: await hash(password, 10),
        role: enumRoleForKey(role),
        roleKey: role,
        warehouseId: roleDef.warehouseScoped ? warehouseId || null : null,
        allowedFeatures: userFeatureMode(role) === "editable" ? allowedFeatures : [],
        createdById: access.userId,
      },
      select: userSelect,
    });
    return NextResponse.json(user, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "Email sudah dipakai" }, { status: 409 });
    }
    console.error("Create user error:", error);
    return NextResponse.json({ error: "Gagal membuat user" }, { status: 500 });
  }
}
