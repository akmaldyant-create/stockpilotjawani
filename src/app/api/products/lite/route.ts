import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { deniesProductApi } from "@/lib/roles";
import { paginationMeta, parsePositiveInt } from "@/lib/pagination";

export const maxDuration = 10;
export const dynamic = "force-dynamic"; // endpoint ber-session tidak boleh diprerender/cache lintas user

// Endpoint ringan: cuma return id, sku, name, isActive untuk dropdown / mapping picker.
// Egress jauh lebih kecil dibanding /api/products yang nge-pull HPP + totalStock per row.
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const paginated = searchParams.has("search") || searchParams.has("page") || searchParams.has("limit");
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (deniesProductApi(access, "GET", "/api/products/lite")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const search = searchParams.get("search")?.trim() ?? "";
    const requestedPage = parsePositiveInt(searchParams.get("page"), 1);
    const limit = Math.min(50, parsePositiveInt(searchParams.get("limit"), 20));
    const where = {
      isActive: true,
      ...(search
        ? {
            OR: [
              { sku: { contains: search, mode: "insensitive" as const } },
              { name: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    if (paginated) {
      const total = await prisma.product.count({ where });
      const pagination = paginationMeta(requestedPage, limit, total);
      const products = await prisma.product.findMany({
        where,
        select: {
          id: true,
          sku: true,
          name: true,
          category: true,
        },
        orderBy: [{ name: "asc" }, { sku: "asc" }],
        skip: pagination.skip,
        take: pagination.limit,
      });
      return NextResponse.json({
        data: products,
        page: pagination.page,
        limit: pagination.limit,
        total: pagination.total,
        totalPages: pagination.totalPages,
      });
    }

    const products = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        id: true,
        sku: true,
        name: true,
        category: true,
      },
      orderBy: [{ name: "asc" }, { sku: "asc" }],
    });
    return NextResponse.json(products);
  } catch (error) {
    console.error("Products lite error:", error);
    return NextResponse.json(paginated ? { error: "Gagal mengambil produk" } : [], { status: 500 });
  }
}
