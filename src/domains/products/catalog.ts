import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  purchaseAvgHppSubquery,
  skuSearchNeedle,
  toSkuSearchItem,
  type SkuSearchCostRow,
} from "@/lib/effective-hpp";
import { positiveInteger } from "./ads-reporting";

const NO_STORE = { "Cache-Control": "private, no-store" };

type SortKey = "sku" | "name" | "category" | "hpp" | "totalStock";
type SortDir = "asc" | "desc";

const ALLOWED_SORT_KEYS: SortKey[] = ["sku", "name", "category", "hpp", "totalStock"];

const SORT_COLUMN: Record<SortKey, string> = {
  sku: "p.sku",
  name: "p.name",
  category: "p.category",
  hpp: "hpp",
  totalStock: '"totalStock"',
};

export async function getSkuCatalog(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const page = positiveInteger(searchParams.get("page"), 1, 10_000);
  const limit = positiveInteger(searchParams.get("limit"), 500, 500);
  const search = (searchParams.get("search") ?? "").trim().slice(0, 100);
  const where: Prisma.ProductWhereInput = search
    ? { sku: { contains: search, mode: "insensitive" } }
    : {};

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      select: { sku: true },
      orderBy: { sku: "asc" },
      take: limit,
      skip: (page - 1) * limit,
    }),
    prisma.product.count({ where }),
  ]);

  return NextResponse.json(
    { products, total, page, totalPages: Math.ceil(total / limit) },
    { headers: NO_STORE },
  );
}

export async function getSkuSearch(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const needle = skuSearchNeedle(searchParams.get("q"));
  const limit = positiveInteger(searchParams.get("limit"), 20, 50);
  if (!needle) {
    return NextResponse.json({ items: [] }, { headers: NO_STORE });
  }

  try {
    const rows = await prisma.$queryRaw<SkuSearchCostRow[]>`
      WITH matched AS (
        SELECT
          p.id,
          p.sku,
          p.name,
          p."parentSku",
          p."isActive",
          p."manualHpp"::float AS "manualHpp",
          p."initialHpp"::float AS "initialHpp",
          CASE
            WHEN strpos(upper(btrim(p.sku)), upper(${needle})) = 1 THEN 0
            ELSE 1
          END AS match_rank
        FROM "Product" p
        WHERE strpos(upper(btrim(p.sku)), upper(${needle})) > 0
           OR strpos(upper(p.name), upper(${needle})) > 0
        ORDER BY match_rank ASC, upper(btrim(p.sku)) ASC, p.id ASC
        LIMIT ${limit}
      )
      SELECT
        m.sku,
        m.name,
        m."parentSku",
        m."isActive",
        m."manualHpp",
        m."initialHpp",
        h.avg_hpp::float AS "purchaseAvg"
      FROM matched m
      LEFT JOIN (
        ${purchaseAvgHppSubquery(Prisma.sql`AND poi."productId" IN (SELECT id FROM matched)`)}
      ) h ON h."productId" = m.id
      ORDER BY m.match_rank ASC, upper(btrim(m.sku)) ASC, m.id ASC
    `;

    return NextResponse.json(
      { items: rows.map((row) => toSkuSearchItem(row)) },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("SKU search API error:", error);
    return NextResponse.json(
      { error: "Database connection failed", items: [] },
      { status: 503, headers: NO_STORE },
    );
  }
}

export async function listActiveProducts(
  searchParams: URLSearchParams,
  options?: { allowCostSort?: boolean },
) {
  const page = positiveInteger(searchParams.get("page"), 1, 10_000);
  const limit = positiveInteger(searchParams.get("limit"), 50, 500);
  const search = searchParams.get("search") ?? "";
  const category = searchParams.get("category");
  const rawSortKey = searchParams.get("sortKey") ?? "name";
  const rawSortDir = searchParams.get("sortDir") ?? "asc";
  const candidateSortKey: SortKey = ALLOWED_SORT_KEYS.includes(rawSortKey as SortKey)
    ? (rawSortKey as SortKey)
    : "name";
  const sortKey: SortKey =
    candidateSortKey === "hpp" && options?.allowCostSort === false
      ? "name"
      : candidateSortKey;
  const sortDir: SortDir = rawSortDir === "desc" ? "desc" : "asc";

  const searchCondition = search
    ? Prisma.sql`AND (p.sku ILIKE ${"%" + search + "%"} OR p.name ILIKE ${"%" + search + "%"})`
    : Prisma.empty;
  const categoryCondition = category
    ? Prisma.sql`AND p.category = ${category}`
    : Prisma.empty;

  const dirSql = sortDir === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const orderColumn = Prisma.raw(SORT_COLUMN[sortKey]);

  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      sku: string;
      name: string;
      category: string | null;
      unit: string;
      isConsumable: boolean;
      hpp: number;
      totalStock: number;
    }>
  >`
    SELECT p.id, p.sku, p.name, p.category, p.unit, p."isConsumable",
           COALESCE(s.total_stock, 0)::int AS "totalStock",
           COALESCE(p."manualHpp", h.avg_hpp, p."initialHpp", 0)::float AS hpp
    FROM "Product" p
    LEFT JOIN (
      SELECT "productId", SUM(quantity)::int AS total_stock
      FROM "Inventory"
      GROUP BY "productId"
    ) s ON s."productId" = p.id
    LEFT JOIN (
      ${purchaseAvgHppSubquery()}
    ) h ON h."productId" = p.id
    WHERE p."isActive" = true ${searchCondition} ${categoryCondition}
    ORDER BY ${orderColumn} ${dirSql} NULLS LAST, p.name ASC
    LIMIT ${limit} OFFSET ${(page - 1) * limit}
  `;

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

  return {
    products: rows,
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

export interface CreateProductInput {
  sku: string;
  name: string;
  category?: string | null;
  description?: string | null;
  unit: string;
  imageUrl?: string | null;
  leadTimeDays: number;
  safetyStock: number;
  isConsumable?: boolean;
}

export async function createProductWithInventory(data: CreateProductInput) {
  const existing = await prisma.product.findUnique({ where: { sku: data.sku } });
  if (existing) return { conflict: true as const };

  const warehouses = await prisma.warehouse.findMany({ where: { isActive: true } });

  const product = await prisma.$transaction(async (tx) => {
    const p = await tx.product.create({
      data: {
        sku: data.sku,
        name: data.name,
        category: data.category || null,
        description: data.description || null,
        unit: data.unit,
        imageUrl: data.imageUrl || null,
        leadTimeDays: data.leadTimeDays,
        safetyStock: data.safetyStock,
        isConsumable: data.isConsumable ?? false,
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

  return { conflict: false as const, product };
}
