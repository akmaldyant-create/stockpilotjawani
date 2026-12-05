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

export async function PUT(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;

  try {
    const apiAuth = await requireApiAccess("/api/shopee-mapping", "PUT");
    if (apiAuth.response) return apiAuth.response;

    const body = await request.json().catch(() => ({}));
    const skuInduk = typeof body?.skuInduk === "string" ? body.skuInduk : "";
    const namaVariasi = typeof body?.namaVariasi === "string" ? body.namaVariasi : "";
    const rawMappings = Array.isArray(body?.mappings) ? body.mappings : [];

    if (!skuInduk.trim() || rawMappings.length === 0) {
      return NextResponse.json({ error: "skuInduk dan minimal satu produk wajib" }, { status: 400 });
    }

    const byProduct = new Map<
      string,
      { productId: string; qtyPerOrder: number; warehouseId: string | null }
    >();
    for (const raw of rawMappings) {
      if (!raw || typeof raw !== "object") continue;
      const productId = typeof raw.productId === "string" ? raw.productId.trim() : "";
      if (!productId) continue;
      const qtyPerOrder = Math.max(1, Number.parseInt(String(raw.qtyPerOrder ?? 1), 10) || 1);
      const warehouseId =
        typeof raw.warehouseId === "string" && raw.warehouseId.trim() ? raw.warehouseId.trim() : null;
      byProduct.set(productId, { productId, qtyPerOrder, warehouseId });
    }
    const prepared = [...byProduct.values()];
    if (prepared.length === 0) {
      return NextResponse.json({ error: "Minimal satu produk valid wajib dipilih" }, { status: 400 });
    }

    const nextProductIds = prepared.map((p) => p.productId);
    await prisma.$transaction(async (tx) => {
      await tx.shopeeMapping.deleteMany({
        where: { skuInduk, namaVariasi, productId: { notIn: nextProductIds } },
      });
      for (const row of prepared) {
        await tx.shopeeMapping.upsert({
          where: { skuInduk_namaVariasi_productId: { skuInduk, namaVariasi, productId: row.productId } },
          create: {
            skuInduk,
            namaVariasi,
            productId: row.productId,
            warehouseId: row.warehouseId,
            qtyPerOrder: row.qtyPerOrder,
          },
          update: {
            warehouseId: row.warehouseId,
            qtyPerOrder: row.qtyPerOrder,
          },
        });
      }
    });

    const flushed = await flushPendingShopeeOrdersForItem(skuInduk, namaVariasi);
    invalidateSidebarAlertsCache();
    return NextResponse.json({ ok: true, count: prepared.length, flushed });
  } catch (error) {
    console.error("Shopee mapping PUT error:", error);
    return NextResponse.json({ error: "Gagal memperbarui mapping Shopee" }, { status: 500 });
  }
}
