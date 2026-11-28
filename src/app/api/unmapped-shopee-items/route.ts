import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function GET(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/unmapped-shopee-items", "GET");
    if (auth.response) return auth.response;
    const { searchParams } = new URL(request.url);
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "50") || 50));
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        prisma.unmappedShopeeItem.findMany({
          orderBy: { lastSeen: "desc" },
          skip,
          take: limit,
        }),
        prisma.unmappedShopeeItem.count(),
      ]);

      return NextResponse.json({ data: items, total, page, limit });
    }

    const items = await prisma.unmappedShopeeItem.findMany({
      orderBy: { lastSeen: "desc" },
    });
    return NextResponse.json(items);
  } catch (error) {
    console.error("Unmapped shopee items GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;
  const { searchParams } = new URL(request.url);
  const skuInduk = searchParams.get("skuInduk");
  const namaVariasi = searchParams.get("namaVariasi") ?? "";

  if (!skuInduk) {
    return NextResponse.json({ error: "skuInduk required" }, { status: 400 });
  }

  try {
    await prisma.unmappedShopeeItem.delete({
      where: { skuInduk_namaVariasi: { skuInduk, namaVariasi } },
    });
  } catch { /* already deleted */ }

  return NextResponse.json({ ok: true });
}
