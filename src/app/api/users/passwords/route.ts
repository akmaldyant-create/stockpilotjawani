import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";

// PIN cuma gembok "unhide" (soft). Pengaman asli: OWNER-only di bawah.
const CREDENTIALS_PIN = process.env.CREDENTIALS_PIN ?? "302001";

export async function GET(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (access.role !== "OWNER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const pin = new URL(request.url).searchParams.get("pin") ?? "";
  if (pin !== CREDENTIALS_PIN) return NextResponse.json({ error: "PIN salah" }, { status: 403 });

  const users = await prisma.user.findMany({
    select: { id: true, name: true, email: true, role: true, isActive: true, plainPassword: true },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
  return NextResponse.json(users);
}
