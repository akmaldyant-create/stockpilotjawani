import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buildAdsReportingCatalogResponse } from "@/lib/ads-reporting-catalog";
import {
  parseAdsReportingAsOf,
  resolveAdsReportingCostAsOf,
  type AdsReportingAsOf,
  type AdsReportingCostEvidenceRow,
} from "@/lib/ads-reporting-costs";
import { purchaseAvgHppSubquery } from "@/lib/effective-hpp";

const NO_STORE = { "Cache-Control": "private, no-store" };

export function positiveInteger(value: string | null, fallback: number, maximum: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(maximum, parsed);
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
    { status: 400, headers: NO_STORE },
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
          ${purchaseAvgHppSubquery()}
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
              applyToHistory: true,
              applyFrom: true,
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
        applyToHistory: mapping.applyToHistory,
        applyFrom: mapping.applyFrom,
      })),
      catalogVersion: snapshot.catalogVersion,
      page,
      limit,
      total: snapshot.total,
    }),
    { headers: NO_STORE },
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
              applyToHistory: true,
              applyFrom: true,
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
        applyToHistory: mapping.applyToHistory,
        applyFrom: mapping.applyFrom,
      })),
      catalogVersion: snapshot.catalogVersion,
      page,
      limit,
      total: snapshot.total,
    }),
    { headers: NO_STORE },
  );
}

export async function getAdsReportingCosts(request: NextRequest) {
  const asOfValues = new URL(request.url).searchParams.getAll("asOf");
  if (asOfValues.length === 0) return getCurrentAdsReportingCosts(request);
  if (asOfValues.length !== 1) return invalidAsOfResponse();
  const asOf = parseAdsReportingAsOf(asOfValues[0]);
  return asOf ? getHistoricalAdsReportingCosts(request, asOf) : invalidAsOfResponse();
}
