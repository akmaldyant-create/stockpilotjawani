import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { flushPendingShopeeOrdersForItem } from "@/lib/upload-helpers";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

export async function GET(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/shopee-mapping", "GET");
    if (auth.response) return auth.response;
    const { searchParams } = new URL(request.url);
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const include = {
      product: { select: { sku: true, name: true } },
      warehouse: { select: { id: true, name: true } },
    };

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "100") || 100));
      const skip = (page - 1) * limit;

      const [mappings, total] = await Promise.all([
        prisma.shopeeMapping.findMany({
          include,
          orderBy: { skuInduk: "asc" },
          skip,
          take: limit,
        }),
        prisma.shopeeMapping.count(),
      ]);

      return NextResponse.json({ data: mappings, total, page, limit });
    }

    const mappings = await prisma.shopeeMapping.findMany({
      include,
      orderBy: { skuInduk: "asc" },
    });
    return NextResponse.json(mappings);
  } catch (error) {
    console.error("Shopee mapping GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/shopee-mapping", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const { skuInduk, namaVariasi, productId, warehouseId, qtyPerOrder } = body;
    const cleanWarehouseId = typeof warehouseId === "string" && warehouseId.trim() ? warehouseId.trim() : null;

    if (!skuInduk || !productId) {
      return NextResponse.json({ error: "skuInduk dan productId wajib" }, { status: 400 });
    }

    const mapping = await prisma.shopeeMapping.upsert({
      where: { skuInduk_namaVariasi_productId: { skuInduk, namaVariasi: namaVariasi ?? "", productId } },
      create: {
        skuInduk,
        namaVariasi: namaVariasi ?? "",
        productId,
        warehouseId: cleanWarehouseId,
        qtyPerOrder: qtyPerOrder ?? 1,
      },
      update: {
        warehouseId: cleanWarehouseId,
        qtyPerOrder: qtyPerOrder ?? 1,
      },
      include: {
        product: { select: { sku: true, name: true } },
        warehouse: { select: { id: true, name: true } },
      },
    });

    // Auto-flush parking lot rows for this item
    const flushed = await flushPendingShopeeOrdersForItem(skuInduk, namaVariasi ?? "");

    invalidateSidebarAlertsCache();
    return NextResponse.json({ ...mapping, flushed }, { status: 201 });
  } catch (error) {
    console.error("Shopee mapping error:", error);
    return NextResponse.json({ error: "Gagal menyimpan mapping" }, { status: 500 });
  }
}
