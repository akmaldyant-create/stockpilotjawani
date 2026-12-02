import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { isBosbotSsoEnabled } from "@/lib/bosbot-sso";
import { isSuperAdmin } from "@/lib/roles";
import { handlePasswordReset } from "@/lib/user-password";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (isBosbotSsoEnabled()) {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!isSuperAdmin(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const target = await prisma.user.findUnique({
      where: { id },
      select: { role: true, roleKey: true },
    });
    if (!target) return NextResponse.json({ error: "User tidak ditemukan" }, { status: 404 });
    const roleKey = target.roleKey?.trim() || target.role;
    const roleDef = await prisma.roleDefinition.findUnique({
      where: { key: roleKey },
      select: { assignableFromHq: true },
    });
    if (roleDef?.assignableFromHq !== false) {
      return NextResponse.json(
        { error: "Password akun internal dikelola di Bosbot HQ. Reset lokal hanya untuk mitra eksternal." },
        { status: 400 },
      );
    }
  }
  return handlePasswordReset(request, id, {
    getAccess,
    findUser: (userId) => prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    }),
    saveHash: async (userId, hashedPassword) => {
      await prisma.user.update({
        where: { id: userId },
        data: { hashedPassword },
        select: { id: true },
      });
    },
  });
}
