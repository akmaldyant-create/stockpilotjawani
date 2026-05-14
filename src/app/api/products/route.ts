import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { productSchema } from "@/lib/validators";
import { Prisma } from "@prisma/client";

export const maxDuration = 10;

type SortKey = "sku" | "name" | "category" | "hpp" | "totalStock";
type SortDir = "asc" | "desc";

const ALLOWED_SORT_KEYS: SortKey[] = ["sku", "name", "category", "hpp", "totalStock"];

// Map sortKey to SQL ORDER BY column (whitelisted — safe from injection)
const SORT_COLUMN: Record<SortKey, string> = {
  sku: "p.sku",
  name: "p.name",
  category: 'p.category',
  hpp: "hpp",
  totalStock: '"totalStock"',
};

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") ?? "1"));
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get("limit") ?? "50")));
    const search = searchParams.get("search") ?? "";
    const category = searchParams.get("category");
    const rawSortKey = searchParams.get("sortKey") ?? "name";
    const rawSortDir = searchParams.get("sortDir") ?? "asc";
    const sortKey: SortKey = ALLOWED_SORT_KEYS.includes(rawSortKey as SortKey)
      ? (rawSortKey as SortKey)
      : "name";
    const sortDir: SortDir = rawSortDir === "desc" ? "desc" : "asc";

    // Build filter conditions
    const searchCondition = search
      ? Prisma.sql`AND (p.sku ILIKE ${"%" + search + "%"} OR p.name ILIKE ${"%" + search + "%"})`
      : Prisma.empty;
    const categoryCondition = category
      ? Prisma.sql`AND p.category = ${category}`
      : Prisma.empty;

    // Sort direction + column (both whitelisted)
    const dirSql = sortDir === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
    const orderColumn = Prisma.raw(SORT_COLUMN[sortKey]);

    // Main query: join Inventory (sum stock) + PurchaseOrderItem (weighted avg HPP)
    // HPP weighted avg: SUM(price * qty) / SUM(qty)
    //   price = COALESCE(adjustedPrice, buyPrice)
    //   qty = COALESCE(receivedQty, quantity)
    //   Prefer RECEIVED POs; fallback to non-CANCELLED if product has no RECEIVED yet
    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        sku: string;
        name: string;
        category: string | null;
        unit: string;
        hpp: number;
        totalStock: number;
      }>
    >`
      SELECT p.id, p.sku, p.name, p.category, p.unit,
             COALESCE(s.total_stock, 0)::int AS "totalStock",
             COALESCE(p."manualHpp", h.avg_hpp, 0)::float AS hpp
      FROM "Product" p
      LEFT JOIN (
        SELECT "productId", SUM(quantity)::int AS total_stock
        FROM "Inventory"
        GROUP BY "productId"
      ) s ON s."productId" = p.id
      LEFT JOIN (
        SELECT poi."productId",
               COALESCE(
                 SUM(CASE WHEN po.status = 'RECEIVED'
                          THEN COALESCE(poi."adjustedPrice", poi."buyPrice") * COALESCE(poi."receivedQty", poi.quantity)
                          END)
                 / NULLIF(SUM(CASE WHEN po.status = 'RECEIVED'
                                   THEN COALESCE(poi."receivedQty", poi.quantity)
                                   END), 0),
                 SUM(COALESCE(poi."adjustedPrice", poi."buyPrice") * COALESCE(poi."receivedQty", poi.quantity))
                 / NULLIF(SUM(COALESCE(poi."receivedQty", poi.quantity)), 0)
               ) AS avg_hpp
        FROM "PurchaseOrderItem" poi
        JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
        WHERE po.status != 'CANCELLED'
        GROUP BY poi."productId"
      ) h ON h."productId" = p.id
      WHERE p."isActive" = true ${searchCondition} ${categoryCondition}
      ORDER BY ${orderColumn} ${dirSql} NULLS LAST, p.name ASC
      LIMIT ${limit} OFFSET ${(page - 1) * limit}
    `;

    // Count for pagination
    const where: Prisma.ProductWhereInput = {
      isActive: true,
      ...(search && {
        OR: [
          { sku: { contains: search, mode: "insensitive" as const } },
          { name: { contains: search, mode: "insensitive" as const } },
        ],
      }),
      ...(category && { category }),
    };
    const total = await prisma.product.count({ where });

    return NextResponse.json({
      products: rows,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Products API error:", error);
    return NextResponse.json(
      { error: "Database connection failed", products: [], total: 0, page: 1, totalPages: 0 },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const parsed = productSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const existing = await prisma.product.findUnique({
    where: { sku: parsed.data.sku },
  });

  if (existing) {
    return NextResponse.json(
      { error: { sku: ["SKU sudah digunakan"] } },
      { status: 400 }
    );
  }

  const warehouses = await prisma.warehouse.findMany({
    where: { isActive: true },
  });

  const product = await prisma.$transaction(async (tx) => {
    const p = await tx.product.create({
      data: {
        sku: parsed.data.sku,
        name: parsed.data.name,
        category: parsed.data.category || null,
        description: parsed.data.description || null,
        unit: parsed.data.unit,
        imageUrl: parsed.data.imageUrl || null,
        leadTimeDays: parsed.data.leadTimeDays,
        safetyStock: parsed.data.safetyStock,
      },
    });

    await tx.inventory.createMany({
      data: warehouses.map((wh) => ({
        productId: p.id,
        warehouseId: wh.id,
        quantity: 0,
      })),
    });

    return p;
  });

  return NextResponse.json(product, { status: 201 });
}
