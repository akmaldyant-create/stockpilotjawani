import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canManageMasterData, canViewCost } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(canViewCost);
  if (auth.response) return auth.response;

  const { id } = await params;
  const links = await prisma.productBuyLink.findMany({
    where: { productId: id },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(links);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();
    const { label, url } = body;

    if (!label || !url) {
      return NextResponse.json({ error: "Label dan URL wajib diisi" }, { status: 400 });
    }

    let normalizedUrl: string;
    try {
      const parsed = new URL(String(url).trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return NextResponse.json({ error: "URL harus diawali http:// atau https://" }, { status: 400 });
      }
      normalizedUrl = parsed.toString();
    } catch {
      return NextResponse.json({ error: "URL harus diawali http:// atau https://" }, { status: 400 });
    }

    const link = await prisma.productBuyLink.create({
      data: { productId: id, label: String(label).trim(), url: normalizedUrl },
    });

    return NextResponse.json(link, { status: 201 });
  } catch (error) {
    console.error("Create buy link error:", error);
    return NextResponse.json({ error: "Gagal menambah link" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const linkId = searchParams.get("linkId");
    if (!linkId) return NextResponse.json({ error: "linkId required" }, { status: 400 });

    await prisma.productBuyLink.delete({ where: { id: linkId, productId: id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Gagal menghapus link" }, { status: 500 });
  }
}
