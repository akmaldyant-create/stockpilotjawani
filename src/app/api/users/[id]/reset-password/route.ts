import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { handlePasswordReset } from "@/lib/user-password";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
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
