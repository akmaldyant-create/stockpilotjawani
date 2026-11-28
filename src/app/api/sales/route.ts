import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canViewCost } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 10;

export async function GET() {
  const auth = await requireRole(canViewCost);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/sales", "GET");
    if (auth.response) return auth.response;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const fourteenDaysAgo = new Date(today); fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
    const sevenDaysAgo = new Date(today); sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const twentyOneDaysAgo = new Date(today); twentyOneDaysAgo.setDate(twentyOneDaysAgo.getDate() - 21);

    // Sebelumnya: fetch up to 10k raw DailySales rows + include product, loop di JS.
    // Egress ~2 MB per call. Sekarang: aggregate di SQL — ~500 product rows ringkasan
    // + ~7k daily rows minimal (productId+date+qty). Egress turun ~80%.
    const productRows = await prisma.$queryRaw<Array<{
      productId: string;
      sku: string;
      name: string;
      category: string | null;
      total14d: number;
      total7d: number;
      totalPrev7d: number;
      ch_scalev: number;
      ch_shopee: number;
      ch_tiktok: number;
    }>>`
      SELECT
        p.id AS "productId",
        p.sku,
        p.name,
        p.category,
        COALESCE(SUM(ds.quantity) FILTER (WHERE ds.date >= ${fourteenDaysAgo}), 0)::int AS total14d,
        COALESCE(SUM(ds.quantity) FILTER (WHERE ds.date >= ${sevenDaysAgo}), 0)::int AS total7d,
        COALESCE(SUM(ds.quantity) FILTER (WHERE ds.date >= ${fourteenDaysAgo} AND ds.date < ${sevenDaysAgo}), 0)::int AS "totalPrev7d",
        COALESCE(SUM(ds.quantity) FILTER (WHERE ds.channel = 'scalev' AND ds.date >= ${fourteenDaysAgo}), 0)::int AS ch_scalev,
        COALESCE(SUM(ds.quantity) FILTER (WHERE ds.channel = 'shopee' AND ds.date >= ${fourteenDaysAgo}), 0)::int AS ch_shopee,
        COALESCE(SUM(ds.quantity) FILTER (WHERE ds.channel = 'tiktok' AND ds.date >= ${fourteenDaysAgo}), 0)::int AS ch_tiktok
      FROM "Product" p
      JOIN "DailySales" ds ON ds."productId" = p.id
      WHERE ds.date >= ${twentyOneDaysAgo}
      GROUP BY p.id, p.sku, p.name, p.category
      ORDER BY total14d DESC
    `;

    // Daily breakdown buat detail per produk per hari (UI render grid 14 hari).
    // Channel digabung — page render-nya cuma date + quantity, ga butuh channel split.
    const dailyRows = await prisma.$queryRaw<Array<{
      productId: string;
      date: string;
      quantity: number;
    }>>`
      SELECT
        "productId",
        TO_CHAR(date, 'YYYY-MM-DD') AS date,
        SUM(quantity)::int AS quantity
      FROM "DailySales"
      WHERE date >= ${fourteenDaysAgo}
      GROUP BY "productId", date
      ORDER BY date DESC
    `;

    // Aggregate total harian buat chart 14 hari (semua produk + semua channel).
    const dailyTotalRows = await prisma.$queryRaw<Array<{
      date: string;
      quantity: number;
    }>>`
      SELECT
        TO_CHAR(date, 'YYYY-MM-DD') AS date,
        SUM(quantity)::int AS quantity
      FROM "DailySales"
      WHERE date >= ${fourteenDaysAgo}
      GROUP BY date
    `;
    const dailyTotalMap = new Map(dailyTotalRows.map((r) => [r.date, r.quantity]));

    // Set dates yang ada data — buat compute missingDates.
    const presentDates = new Set<string>(dailyRows.map((r) => r.date));

    // Merge dailyRows ke products map.
    const dailyByProduct = new Map<string, { date: string; quantity: number; channel: string }[]>();
    for (const r of dailyRows) {
      const arr = dailyByProduct.get(r.productId) ?? [];
      arr.push({ date: r.date, quantity: r.quantity, channel: "all" });
      dailyByProduct.set(r.productId, arr);
    }

    const products = productRows.map((p) => {
      const avg7d = p.total7d / 7;
      const avg14d = p.total14d / 14;
      const avgPrev7d = p.totalPrev7d / 7;
      let trendPercent = 0;
      if (avgPrev7d > 0) trendPercent = ((avg7d - avgPrev7d) / avgPrev7d) * 100;
      else if (avg7d > 0) trendPercent = 100;

      return {
        productId: p.productId,
        sku: p.sku,
        name: p.name,
        category: p.category,
        total14d: p.total14d,
        avg7d,
        avg14d,
        trendPercent,
        channels: { scalev: p.ch_scalev, shopee: p.ch_shopee, tiktok: p.ch_tiktok },
        dailyData: dailyByProduct.get(p.productId) ?? [],
      };
    });

    // Categories aggregate dari productRows (dalam memory, cuma ~500 row).
    const categoryMap = new Map<string, { total14d: number; total7d: number; totalPrev7d: number; skuCount: number }>();
    for (const p of productRows) {
      const cat = p.category ?? "Tanpa Kategori";
      const c = categoryMap.get(cat) ?? { total14d: 0, total7d: 0, totalPrev7d: 0, skuCount: 0 };
      c.total14d += p.total14d;
      c.total7d += p.total7d;
      c.totalPrev7d += p.totalPrev7d;
      c.skuCount++;
      categoryMap.set(cat, c);
    }
    const categories = Array.from(categoryMap.entries())
      .map(([name, data]) => {
        const avg7d = data.total7d / 7;
        const avgPrev7d = data.totalPrev7d / 7;
        let trendPercent = 0;
        if (avgPrev7d > 0) trendPercent = ((avg7d - avgPrev7d) / avgPrev7d) * 100;
        else if (avg7d > 0) trendPercent = 100;
        return {
          name,
          total14d: data.total14d,
          avg7d,
          avg14d: data.total14d / 14,
          trendPercent,
          skuCount: data.skuCount,
        };
      })
      .sort((a, b) => b.total14d - a.total14d);

    const overallTotal14d = products.reduce((s, p) => s + p.total14d, 0);
    const overallAvg7d = products.reduce((s, p) => s + p.avg7d, 0);
    const overallAvg14d = products.reduce((s, p) => s + p.avg14d, 0);

    // Missing dates: 14 hari terakhir yang sama sekali nggak ada row DailySales.
    // Exclude hari ini (belum tentu sync — cron jalan besok pagi).
    // Sekaligus susun dailyTotals[] ordered (oldest → newest) buat chart, fill 0 untuk hari kosong.
    const missingDates: string[] = [];
    const dailyTotals: { date: string; quantity: number }[] = [];
    for (let i = 14; i >= 1; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split("T")[0];
      if (!presentDates.has(key)) missingDates.push(key);
      dailyTotals.push({ date: key, quantity: dailyTotalMap.get(key) ?? 0 });
    }

    return NextResponse.json({
      products,
      categories,
      overall: {
        total14d: overallTotal14d,
        avg7d: overallAvg7d,
        avg14d: overallAvg14d,
        productCount: products.length,
      },
      missingDates,
      dailyTotals,
    });
  } catch (error) {
    console.error("Sales API error:", error);
    return NextResponse.json(
      { products: [], categories: [], overall: { total14d: 0, avg7d: 0, avg14d: 0, productCount: 0 }, missingDates: [] },
      { status: 503 }
    );
  }
}
