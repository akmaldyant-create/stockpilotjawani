import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const auth = await requireApiAccess("/api/packers", "GET");
    if (auth.response) return auth.response;
    const packers = await prisma.packer.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
    });
    return NextResponse.json(packers);
  } catch (error) {
    console.error("Packers API error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiAccess("/api/packers", "POST");
    if (auth.response) return auth.response;
    const { name } = await request.json();
    const cleanName = (name ?? "").trim();
    if (!cleanName) {
      return NextResponse.json({ error: "Nama wajib diisi" }, { status: 400 });
    }
    const packer = await prisma.packer.upsert({
      where: { name: cleanName },
      create: { name: cleanName },
      update: { active: true },
    });
    return NextResponse.json(packer, { status: 201 });
  } catch (error) {
    console.error("Packer create error:", error);
    return NextResponse.json({ error: "Gagal menyimpan packer" }, { status: 500 });
  }
}
