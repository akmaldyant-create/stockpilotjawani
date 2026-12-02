import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

export async function GET(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/gudang-mapping", "GET");
    if (auth.response) return auth.response;
    const { searchParams } = new URL(request.url);
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const include = { product: { select: { sku: true, name: true } } };

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "100") || 100));
      const skip = (page - 1) * limit;

      const [mappings, total] = await Promise.all([
        prisma.gudangMapping.findMany({
          include,
          orderBy: { gudangSku: "asc" },
          skip,
          take: limit,
        }),
        prisma.gudangMapping.count(),
      ]);

      return NextResponse.json({ data: mappings, total, page, limit });
    }

    const mappings = await prisma.gudangMapping.findMany({
      include,
      orderBy: { gudangSku: "asc" },
    });
    return NextResponse.json(mappings);
  } catch (error) {
    console.error("Gudang mapping GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/gudang-mapping", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const { gudangSku, productId } = body;

    if (!gudangSku || !productId) {
      return NextResponse.json({ error: "gudangSku dan productId wajib" }, { status: 400 });
    }

    const mapping = await prisma.gudangMapping.upsert({
      where: { gudangSku },
      create: { gudangSku, productId },
      update: { productId },
      include: { product: { select: { sku: true, name: true } } },
    });

    invalidateSidebarAlertsCache();
    return NextResponse.json(mapping, { status: 201 });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "SKU gudang sudah di-mapping" }, { status: 409 });
    }
    return NextResponse.json({ error: "Gagal menyimpan mapping" }, { status: 500 });
  }
}
