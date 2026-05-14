import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

// Mirrors the NEW logic in src/app/api/products/route.ts and
// src/app/api/products/[id]/purchase-history/route.ts:
//   prefer RECEIVED weighted avg; fallback to non-CANCELLED if no RECEIVED.
async function main() {
  const skus = [
    "KCM-MKL-GRAY DOFF 50-60 (+2)",
    "KCM-MKL-HITAM 41-50 (+125)",
    "PRT-KICM",
    "KSH-TRF",
    "KCM-CLS-BENING-60",
    "RMT-CPD",
  ];

  const rows = await prisma.$queryRaw<Array<{
    sku: string;
    name: string;
    hpp_new: number;
    n_received: number;
    n_other: number;
  }>>`
    SELECT p.sku, p.name,
           COALESCE(
             SUM(CASE WHEN po.status = 'RECEIVED'
                      THEN COALESCE(poi."adjustedPrice", poi."buyPrice") * COALESCE(poi."receivedQty", poi.quantity)
                      END)
             / NULLIF(SUM(CASE WHEN po.status = 'RECEIVED'
                               THEN COALESCE(poi."receivedQty", poi.quantity)
                               END), 0),
             SUM(COALESCE(poi."adjustedPrice", poi."buyPrice") * COALESCE(poi."receivedQty", poi.quantity))
             / NULLIF(SUM(COALESCE(poi."receivedQty", poi.quantity)), 0)
           ) AS hpp_new,
           SUM(CASE WHEN po.status = 'RECEIVED' THEN 1 ELSE 0 END)::int AS n_received,
           SUM(CASE WHEN po.status IN ('ORDERED','PAID') THEN 1 ELSE 0 END)::int AS n_other
    FROM "PurchaseOrderItem" poi
    JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
    JOIN "Product" p ON p.id = poi."productId"
    WHERE po.status != 'CANCELLED' AND p.sku = ANY(${skus})
    GROUP BY p.id, p.sku, p.name
  `;

  console.log("=== HPP setelah logic baru (RECEIVED dulu, fallback non-CANCELLED) ===");
  rows.forEach((r) => {
    const src = r.n_received > 0 ? "RECEIVED" : "fallback non-CANCELLED";
    console.log(`SKU=${r.sku} | ${r.name}`);
    console.log(`  HPP = ${Math.round(Number(r.hpp_new))}  (sumber: ${src}, n_recv=${r.n_received}, n_other=${r.n_other})`);
  });
}

main().finally(() => prisma.$disconnect());
