import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { readR2JsonCache, writeR2JsonCache } from "@/lib/cloudflare/r2-json-cache";
import { prisma } from "@/lib/prisma";
import { canViewCost, deniesProductApi } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 10;

const LAST_SUPPLIERS_CACHE_TTL_MS = 300_000;
const LAST_SUPPLIERS_R2_KEY = "_stokin-cache/last-suppliers-v1.json";

type LastSupplierMap = Record<
  string,
  { supplierId: string; supplierName: string | null; lastBuyPrice: number; lastDate: string }
>;

let cachedLastSuppliers: { data: LastSupplierMap; expiresAt: number } | null = null;

/**
 * Returns the most recent supplier per product based on purchase history.
 * Used by the pembelian page to group "Perlu Beli" items by their last supplier
 * and auto-prefill supplier in the bulk buy dialog.
 *
 * Shape: { [productId]: { supplierId, supplierName, lastBuyPrice, lastDate } }
 */
export async function GET() {
  const auth = await requireRole(canViewCost);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/products/last-suppliers", "GET");
    if (auth.response) return auth.response;
    if (deniesProductApi(auth.access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const now = Date.now();
    if (cachedLastSuppliers && cachedLastSuppliers.expiresAt > now) {
      return NextResponse.json(cachedLastSuppliers.data);
    }

    const fromR2 = await readR2JsonCache<LastSupplierMap>(LAST_SUPPLIERS_R2_KEY);
    if (fromR2) {
      cachedLastSuppliers = { data: fromR2, expiresAt: Date.now() + LAST_SUPPLIERS_CACHE_TTL_MS };
      return NextResponse.json(fromR2);
    }

    const rows = await prisma.$queryRaw<
      Array<{
        productId: string;
        supplierId: string;
        supplierName: string | null;
        lastBuyPrice: number;
        lastDate: Date;
      }>
    >`
      SELECT DISTINCT ON (poi."productId")
        poi."productId" AS "productId",
        po."supplierId" AS "supplierId",
        s.name AS "supplierName",
        COALESCE(poi."adjustedPrice", poi."buyPrice")::float AS "lastBuyPrice",
        po."orderDate" AS "lastDate"
      FROM "PurchaseOrderItem" poi
      JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
      LEFT JOIN "Supplier" s ON s.id = po."supplierId"
      WHERE po.status != 'CANCELLED' AND po."supplierId" IS NOT NULL
      ORDER BY poi."productId", po."orderDate" DESC
    `;

    const map: LastSupplierMap = {};
    for (const row of rows) {
      map[row.productId] = {
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        lastBuyPrice: row.lastBuyPrice,
        lastDate: new Date(row.lastDate).toISOString(),
      };
    }

    cachedLastSuppliers = { data: map, expiresAt: Date.now() + LAST_SUPPLIERS_CACHE_TTL_MS };
    writeR2JsonCache(LAST_SUPPLIERS_R2_KEY, map, LAST_SUPPLIERS_CACHE_TTL_MS);

    return NextResponse.json(map);
  } catch (error) {
    console.error("Last suppliers error:", error);
    return NextResponse.json({}, { status: 503 });
  }
}
