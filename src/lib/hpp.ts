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

const MS_PER_DAY = 86_400_000;

// Resolver HPP "point-in-time": HPP produk seperti yang berlaku PADA tanggal transaksi,
// bukan weighted terbaru. Dipakai biar total HPP retur & mutasi stok tidak ikut bergeser
// tiap ada PO baru di kemudian hari.
//
// Precedence sama dengan getHppMap: manualHpp dulu, lalu weighted avg PO RECEIVED yang
// receivedDate-nya <= tanggal transaksi (granularitas hari). Fallback "non-cancelled"
// sengaja tidak dipakai di sini karena PO belum-received tidak punya tanggal realisasi cost.
//
// Mengembalikan `null` kalau HPP benar-benar tidak diketahui (tidak ada manualHpp DAN belum
// ada PO RECEIVED s/d tanggal itu) — supaya caller bisa membedakan "HPP hilang" dari "HPP = 0
// yang disengaja", lalu kasih peringatan biar total tidak diam-diam understated.
//
// Bangun timeline kumulatif per produk sekali, lalu lookup via binary search (efisien walau
// dipanggil ribuan kali untuk halaman mutasi stok).
export async function getHppAsOfResolver(): Promise<(productId: string, date: Date) => number | null> {
  const [products, poRows] = await Promise.all([
    prisma.product.findMany({ select: { id: true, manualHpp: true } }),
    prisma.$queryRaw<Array<{ productId: string; receivedDate: Date; price: number; qty: number }>>`
      SELECT poi."productId"                                   AS "productId",
             po."receivedDate"                                 AS "receivedDate",
             COALESCE(poi."adjustedPrice", poi."buyPrice")::float AS price,
             COALESCE(poi."receivedQty", poi.quantity)::float     AS qty
      FROM "PurchaseOrderItem" poi
      JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
      WHERE po.status = 'RECEIVED' AND po."receivedDate" IS NOT NULL
      ORDER BY poi."productId", po."receivedDate"
    `,
  ]);

  const manualHpp = new Map<string, number | null>();
  for (const p of products) manualHpp.set(p.id, p.manualHpp);

  // timeline[productId] = entries terurut by day; cumValue/cumQty = akumulasi s/d hari itu.
  const timelines = new Map<string, { day: number; cumValue: number; cumQty: number }[]>();
  for (const r of poRows) {
    const day = Math.floor(new Date(r.receivedDate).getTime() / MS_PER_DAY);
    let arr = timelines.get(r.productId);
    if (!arr) { arr = []; timelines.set(r.productId, arr); }
    const prev = arr.length ? arr[arr.length - 1] : { cumValue: 0, cumQty: 0 };
    const cumValue = prev.cumValue + r.price * r.qty;
    const cumQty = prev.cumQty + r.qty;
    // PO di hari yang sama digabung jadi satu step.
    if (arr.length && arr[arr.length - 1].day === day) {
      arr[arr.length - 1].cumValue = cumValue;
      arr[arr.length - 1].cumQty = cumQty;
    } else {
      arr.push({ day, cumValue, cumQty });
    }
  }

  return (productId: string, date: Date): number | null => {
    const manual = manualHpp.get(productId);
    if (manual != null) return manual; // termasuk 0 yang disengaja
    const arr = timelines.get(productId);
    if (!arr || arr.length === 0) return null; // tidak pernah ada PO RECEIVED
    const txDay = Math.floor(date.getTime() / MS_PER_DAY);
    // entri terakhir dengan day <= txDay (binary search).
    let lo = 0, hi = arr.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].day <= txDay) { idx = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (idx < 0) return null; // belum ada PO RECEIVED s/d tanggal transaksi
    const e = arr[idx];
    return e.cumQty > 0 ? e.cumValue / e.cumQty : null;
  };
}
