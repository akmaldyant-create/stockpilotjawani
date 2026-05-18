import { prisma } from "@/lib/prisma";

// Fallback bertingkat:
//   1) Product.manualHpp (manual)
//   2) Weighted avg PurchaseOrderItem status RECEIVED
//   3) Weighted avg PurchaseOrderItem status non-CANCELLED
//   4) 0
// SQL fragment dijaga konsisten dengan /api/products (route.ts) — kalau formula
// di sana berubah, sync ke sini juga.
export async function getHppMap(): Promise<Record<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ id: string; hpp: number }>>`
    SELECT p.id,
           COALESCE(p."manualHpp", h.avg_hpp, 0)::float AS hpp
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
    WHERE p."isActive" = true
  `;
  return Object.fromEntries(rows.map((r) => [r.id, r.hpp]));
}
