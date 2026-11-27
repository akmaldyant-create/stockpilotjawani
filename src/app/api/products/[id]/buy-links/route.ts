import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireApiAccess(`/api/products/${id}/buy-links`, "GET");
  if (auth.response) return auth.response;
  if (auth.access.role === "STOCK_VIEWER") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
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
  try {
    const { id } = await params;
    const auth = await requireApiAccess(`/api/products/${id}/buy-links`, "POST");
    if (auth.response) return auth.response;
    if (auth.access.role === "STOCK_VIEWER") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await request.json();
    const { label, url } = body;

    if (!label || !url) {
      return NextResponse.json({ error: "Label dan URL wajib diisi" }, { status: 400 });
    }

    const link = await prisma.productBuyLink.create({
      data: { productId: id, label, url },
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
  try {
    const { id } = await params;
    const auth = await requireApiAccess(`/api/products/${id}/buy-links`, "DELETE");
    if (auth.response) return auth.response;
    if (auth.access.role === "STOCK_VIEWER") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(request.url);
    const linkId = searchParams.get("linkId");
    if (!linkId) return NextResponse.json({ error: "linkId required" }, { status: 400 });

    await prisma.productBuyLink.delete({ where: { id: linkId, productId: id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Gagal menghapus link" }, { status: 500 });
  }
}
