import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { productSchema } from "@/lib/validators";
import { Prisma } from "@prisma/client";
import { isStockpilotReadOnlyRequest } from "@/lib/server-api-auth";
import {
  buildAdsReportingCatalogResponse,
  STOCKPILOT_READ_ONLY_PRODUCT_VIEWS,
} from "@/lib/ads-reporting-catalog";
import {
  parseAdsReportingAsOf,
  resolveAdsReportingCostAsOf,
  type AdsReportingAsOf,
  type AdsReportingCostEvidenceRow,
} from "@/lib/ads-reporting-costs";
import { getAccess } from "@/lib/access";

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

function positiveInteger(value: string | null, fallback: number, maximum: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(maximum, parsed);
}

async function getSkuCatalog(request: NextRequest) {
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
    {
      products,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function getCurrentAdsReportingCosts(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const page = positiveInteger(searchParams.get("page"), 1, 10_000);
  const limit = positiveInteger(searchParams.get("limit"), 500, 500);
  const offset = (page - 1) * limit;

  const snapshot = await prisma.$transaction(async (tx) => {
    const [productRows, total, mappingRows, versionRows] = await Promise.all([
      tx.$queryRaw<Array<{ sku: string; name: string; hpp: number | null; parentSku: string | null }>>`
        SELECT p.sku, p.name, p."parentSku",
               COALESCE(p."manualHpp", h.avg_hpp, p."initialHpp")::float AS hpp
        FROM "Product" p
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
        ORDER BY upper(btrim(p.sku)) ASC, p.id ASC
        LIMIT ${limit} OFFSET ${offset}
      `,
      tx.product.count(),
      page === 1
        ? tx.scalevMapping.findMany({
            select: {
              itemName: true,
              qtyPerOrder: true,
              offerSku: true,
              reportingParentSku: true,
              isPrimary: true,
              product: { select: { sku: true } },
            },
            orderBy: [{ itemName: "asc" }, { productId: "asc" }],
          })
        : Promise.resolve([]),
      tx.$queryRaw<Array<{ catalogVersion: string }>>`
        SELECT md5(concat_ws('|',
          (SELECT count(*)::text FROM "Product"),
          (SELECT COALESCE(max("updatedAt")::text, '') FROM "Product"),
          (SELECT count(*)::text FROM "ScalevMapping"),
          (SELECT COALESCE(max("updatedAt")::text, '') FROM "ScalevMapping"),
          (SELECT count(*)::text FROM "PurchaseOrderItem"),
          (SELECT count(*)::text FROM "PurchaseOrder"),
          (SELECT COALESCE(max("updatedAt")::text, '') FROM "PurchaseOrder")
        )) AS "catalogVersion"
      `,
    ]);
    return {
      productRows,
      total,
      mappingRows,
      catalogVersion: String(versionRows[0]?.catalogVersion ?? "").trim(),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  if (!snapshot.catalogVersion) {
    throw new Error("Versi snapshot katalog reporting gagal dibentuk");
  }

  return NextResponse.json(
    buildAdsReportingCatalogResponse({
      productRows: snapshot.productRows,
      mappingRows: snapshot.mappingRows.map((mapping) => ({
        itemName: mapping.itemName,
        sku: mapping.product.sku,
        qtyPerOrder: mapping.qtyPerOrder,
        offerSku: mapping.offerSku,
        reportingParentSku: mapping.reportingParentSku,
        isPrimary: mapping.isPrimary,
      })),
      catalogVersion: snapshot.catalogVersion,
      page,
      limit,
      total: snapshot.total,
    }),
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

type HistoricalProductRow = {
  id: string;
  sku: string;
  name: string;
  parentSku: string | null;
  manualHpp: number | null;
  initialHpp: number | null;
};

function groupCostEvidence(rows: AdsReportingCostEvidenceRow[]) {
  const grouped = new Map<string, AdsReportingCostEvidenceRow[]>();
  for (const row of rows) {
    const productRows = grouped.get(row.productId) ?? [];
    productRows.push(row);
    grouped.set(row.productId, productRows);
  }
  return grouped;
}

function invalidAsOfResponse() {
  return NextResponse.json(
    { error: "Parameter asOf harus berupa satu tanggal valid dengan format YYYY-MM-DD" },
    { status: 400, headers: { "Cache-Control": "private, no-store" } },
  );
}

async function getHistoricalAdsReportingCosts(request: NextRequest, asOf: AdsReportingAsOf) {
  const { searchParams } = new URL(request.url);
  const page = positiveInteger(searchParams.get("page"), 1, 10_000);
  const limit = positiveInteger(searchParams.get("limit"), 500, 500);
  const offset = (page - 1) * limit;

  const snapshot = await prisma.$transaction(async (tx) => {
    const productRows = await tx.$queryRaw<HistoricalProductRow[]>`
      SELECT p.id, p.sku, p.name, p."parentSku",
             p."manualHpp"::float AS "manualHpp",
             p."initialHpp"::float AS "initialHpp"
      FROM "Product" p
      ORDER BY upper(btrim(p.sku)) ASC, p.id ASC
      LIMIT ${limit} OFFSET ${offset}
    `;
    const productIds = productRows.map((product) => product.id);

    const receivedRowsPromise: Promise<AdsReportingCostEvidenceRow[]> = productIds.length === 0
      ? Promise.resolve([])
      : tx.$queryRaw<AdsReportingCostEvidenceRow[]>`
          SELECT poi."productId" AS "productId",
                 po.id AS "purchaseOrderId",
                 poi.id AS "purchaseOrderItemId",
                 po.status::text AS status,
                 po."receivedDate" AS "effectiveAt",
                 COALESCE(poi."adjustedPrice", poi."buyPrice")::float AS price,
                 COALESCE(poi."receivedQty", poi.quantity)::float AS qty
          FROM "PurchaseOrderItem" poi
          JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
          WHERE po.status = 'RECEIVED'
            AND po."receivedDate" IS NOT NULL
            AND po."receivedDate" < ${asOf.endExclusive}
            AND poi."approvalStatus" != 'REJECTED'
            AND poi."productId" IN (${Prisma.join(productIds)})
          ORDER BY poi."productId", po."receivedDate", po.id, poi.id
        `;
    const committedRowsPromise: Promise<AdsReportingCostEvidenceRow[]> = productIds.length === 0
      ? Promise.resolve([])
      : tx.$queryRaw<AdsReportingCostEvidenceRow[]>`
          SELECT poi."productId" AS "productId",
                 po.id AS "purchaseOrderId",
                 poi.id AS "purchaseOrderItemId",
                 po.status::text AS status,
                 COALESCE(po."approvedAt", po."orderDate") AS "effectiveAt",
                 COALESCE(poi."adjustedPrice", poi."buyPrice")::float AS price,
                 COALESCE(poi."approvedQty", poi.quantity)::float AS qty
          FROM "PurchaseOrderItem" poi
          JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
          WHERE (
              po.status IN ('APPROVED', 'ORDERED', 'PAID')
              OR (
                po.status = 'RECEIVED'
                AND (
                  po."receivedDate" IS NULL
                  OR po."receivedDate" >= ${asOf.endExclusive}
                )
              )
            )
            AND COALESCE(po."approvedAt", po."orderDate") < ${asOf.endExclusive}
            AND poi."approvalStatus" != 'REJECTED'
            AND poi."productId" IN (${Prisma.join(productIds)})
          ORDER BY poi."productId", COALESCE(po."approvedAt", po."orderDate"), po.id, poi.id
        `;

    const [total, mappingRows, versionRows, receivedRows, committedRows] = await Promise.all([
      tx.product.count(),
      page === 1
        ? tx.scalevMapping.findMany({
            select: {
              itemName: true,
              qtyPerOrder: true,
              offerSku: true,
              reportingParentSku: true,
              isPrimary: true,
              product: { select: { sku: true } },
            },
            orderBy: [{ itemName: "asc" }, { productId: "asc" }],
          })
        : Promise.resolve([]),
      tx.$queryRaw<Array<{ catalogVersion: string }>>`
        SELECT md5(concat_ws('|',
          'ads-reporting-costs-as-of-v1',
          ${asOf.value}::text,
          (SELECT count(*)::text FROM "Product"),
          (SELECT COALESCE(max("updatedAt")::text, '') FROM "Product"),
          (SELECT count(*)::text FROM "ScalevMapping"),
          (SELECT COALESCE(max("updatedAt")::text, '') FROM "ScalevMapping"),
          (SELECT count(*)::text FROM "PurchaseOrderItem"),
          (SELECT md5(COALESCE(string_agg(
            md5(jsonb_build_array(
              poi.id, poi."purchaseOrderId", poi."productId", poi.quantity,
              poi."buyPrice", poi."adjustedPrice", poi."receivedQty",
              poi."approvalStatus"::text, poi."approvedQty"
            )::text),
            '' ORDER BY poi.id
          ), '')) FROM "PurchaseOrderItem" poi),
          (SELECT count(*)::text FROM "PurchaseOrder"),
          (SELECT COALESCE(max("updatedAt")::text, '') FROM "PurchaseOrder")
        )) AS "catalogVersion"
      `,
      receivedRowsPromise,
      committedRowsPromise,
    ]);

    return {
      productRows,
      total,
      mappingRows,
      receivedRows,
      committedRows,
      catalogVersion: String(versionRows[0]?.catalogVersion ?? "").trim(),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  if (!snapshot.catalogVersion) {
    throw new Error("Versi snapshot katalog historical reporting gagal dibentuk");
  }

  const receivedByProduct = groupCostEvidence(snapshot.receivedRows);
  const committedByProduct = groupCostEvidence(snapshot.committedRows);
  const productRows = snapshot.productRows.map((product) => {
    const cost = resolveAdsReportingCostAsOf({
      productId: product.id,
      sku: product.sku,
      asOf,
      manualHpp: product.manualHpp,
      initialHpp: product.initialHpp,
      receivedRows: receivedByProduct.get(product.id) ?? [],
      committedRows: committedByProduct.get(product.id) ?? [],
    });
    return {
      sku: product.sku,
      name: product.name,
      parentSku: product.parentSku,
      hpp: cost.value,
      cost,
    };
  });

  return NextResponse.json(
    buildAdsReportingCatalogResponse({
      productRows,
      mappingRows: snapshot.mappingRows.map((mapping) => ({
        itemName: mapping.itemName,
        sku: mapping.product.sku,
        qtyPerOrder: mapping.qtyPerOrder,
        offerSku: mapping.offerSku,
        reportingParentSku: mapping.reportingParentSku,
        isPrimary: mapping.isPrimary,
      })),
      catalogVersion: snapshot.catalogVersion,
      page,
      limit,
      total: snapshot.total,
    }),
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function getAdsReportingCosts(request: NextRequest) {
  const asOfValues = new URL(request.url).searchParams.getAll("asOf");
  if (asOfValues.length === 0) return getCurrentAdsReportingCosts(request);
  if (asOfValues.length !== 1) return invalidAsOfResponse();
  const asOf = parseAdsReportingAsOf(asOfValues[0]);
  return asOf ? getHistoricalAdsReportingCosts(request, asOf) : invalidAsOfResponse();
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const readOnlyRequest = isStockpilotReadOnlyRequest(request);
    const requestedView = searchParams.get("view");
    const wantsReadOnlyView = requestedView != null
      && STOCKPILOT_READ_ONLY_PRODUCT_VIEWS.has(requestedView);

    if (readOnlyRequest) {
      if (!wantsReadOnlyView) {
        return NextResponse.json(
          { error: "Token read-only hanya dapat mengakses katalog SKU atau biaya reporting iklan" },
          { status: 400 },
        );
      }
      return requestedView === "ads-reporting-costs"
        ? await getAdsReportingCosts(request)
        : await getSkuCatalog(request);
    }
    if (wantsReadOnlyView) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (access.role === "STOCK_VIEWER") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const page = positiveInteger(searchParams.get("page"), 1, 10_000);
    const limit = positiveInteger(searchParams.get("limit"), 50, 500);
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
             COALESCE(p."manualHpp", h.avg_hpp, p."initialHpp", 0)::float AS hpp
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
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (access.role === "STOCK_VIEWER") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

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
