import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canViewCost, deniesProductApi } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 10;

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

    const map: Record<
      string,
      { supplierId: string; supplierName: string | null; lastBuyPrice: number; lastDate: string }
    > = {};
    for (const row of rows) {
      map[row.productId] = {
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        lastBuyPrice: row.lastBuyPrice,
        lastDate: row.lastDate.toISOString(),
      };
    }

    return NextResponse.json(map);
  } catch (error) {
    console.error("Last suppliers error:", error);
    return NextResponse.json({}, { status: 503 });
  }
}
