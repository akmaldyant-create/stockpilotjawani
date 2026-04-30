import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 10;

export async function GET() {
  try {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    // 14 days ago
    const fourteenDaysAgo = new Date(today);
    fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);

    // 7 days ago
    const sevenDaysAgo = new Date(today);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    // 21 days ago (for previous 7-day comparison)
    const twentyOneDaysAgo = new Date(today);
    twentyOneDaysAgo.setDate(twentyOneDaysAgo.getDate() - 21);

    // Get all sales data for last 21 days (need prev 7d for trend)
    // Safety cap: 10000 rows untuk prevent runaway egress.
    const salesData = await prisma.dailySales.findMany({
      where: { date: { gte: twentyOneDaysAgo } },
      include: {
        product: {
          select: { id: true, sku: true, name: true, category: true },
        },
      },
      orderBy: { date: "desc" },
      take: 10000,
    });

    // Group by product
    const productMap = new Map<
      string,
      {
        productId: string;
        sku: string;
        name: string;
        category: string | null;
        dailyData: { date: string; quantity: number; channel: string }[];
        total14d: number;
        total7d: number;
        totalPrev7d: number;
        channels: { scalev: number; shopee: number; tiktok: number };
      }
    >();

    for (const sale of salesData) {
      const pid = sale.product.id;
      if (!productMap.has(pid)) {
        productMap.set(pid, {
          productId: pid,
          sku: sale.product.sku,
          name: sale.product.name,
          category: sale.product.category,
          dailyData: [],
          total14d: 0,
          total7d: 0,
          totalPrev7d: 0,
          channels: { scalev: 0, shopee: 0, tiktok: 0 },
        });
      }

      const entry = productMap.get(pid)!;
      const saleDate = new Date(sale.date);
      const ch = (sale.channel ?? "scalev") as "scalev" | "shopee" | "tiktok";

      if (saleDate >= fourteenDaysAgo) {
        entry.dailyData.push({
          date: sale.date.toISOString().split("T")[0],
          quantity: sale.quantity,
          channel: ch,
        });
        entry.total14d += sale.quantity;
        if (ch in entry.channels) entry.channels[ch] += sale.quantity;
      }

      if (saleDate >= sevenDaysAgo) {
        entry.total7d += sale.quantity;
      } else if (saleDate >= fourteenDaysAgo && saleDate < sevenDaysAgo) {
        entry.totalPrev7d += sale.quantity;
      }
    }

    // Build response
    const products = Array.from(productMap.values()).map((p) => {
      const avg7d = p.total7d / 7;
      const avg14d = p.total14d / 14;
      const avgPrev7d = p.totalPrev7d / 7;

      let trendPercent = 0;
      if (avgPrev7d > 0) {
        trendPercent = ((avg7d - avgPrev7d) / avgPrev7d) * 100;
      } else if (avg7d > 0) {
        trendPercent = 100;
      }

      // Sort daily data by date desc
      p.dailyData.sort((a, b) => b.date.localeCompare(a.date));

      return {
        productId: p.productId,
        sku: p.sku,
        name: p.name,
        category: p.category,
        total14d: p.total14d,
        avg7d,
        avg14d,
        trendPercent,
        channels: p.channels,
        dailyData: p.dailyData,
      };
    });

    // Sort by total14d desc (highest sales first)
    products.sort((a, b) => b.total14d - a.total14d);

    // Category summary
    const categoryMap = new Map<
      string,
      { total14d: number; total7d: number; totalPrev7d: number; skuCount: number }
    >();

    for (const p of productMap.values()) {
      const cat = p.category ?? "Tanpa Kategori";
      if (!categoryMap.has(cat)) {
        categoryMap.set(cat, { total14d: 0, total7d: 0, totalPrev7d: 0, skuCount: 0 });
      }
      const c = categoryMap.get(cat)!;
      c.total14d += p.total14d;
      c.total7d += p.total7d;
      c.totalPrev7d += p.totalPrev7d;
      c.skuCount++;
    }

    const categories = Array.from(categoryMap.entries())
      .map(([name, data]) => {
        const avg7d = data.total7d / 7;
        const avgPrev7d = data.totalPrev7d / 7;
        let trendPercent = 0;
        if (avgPrev7d > 0) {
          trendPercent = ((avg7d - avgPrev7d) / avgPrev7d) * 100;
        } else if (avg7d > 0) {
          trendPercent = 100;
        }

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

    // Overall totals
    const overallTotal14d = products.reduce((s, p) => s + p.total14d, 0);
    const overallAvg7d = products.reduce((s, p) => s + p.avg7d, 0);
    const overallAvg14d = products.reduce((s, p) => s + p.avg14d, 0);

    // Missing dates: 14 hari terakhir yang sama sekali nggak ada row DailySales.
    // Exclude hari ini (belum tentu sync — cron jalan besok pagi).
    const presentDates = new Set<string>();
    for (const sale of salesData) {
      if (sale.date >= fourteenDaysAgo) {
        presentDates.add(sale.date.toISOString().split("T")[0]);
      }
    }
    const missingDates: string[] = [];
    for (let i = 14; i >= 1; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split("T")[0];
      if (!presentDates.has(key)) missingDates.push(key);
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
    });
  } catch (error) {
    console.error("Sales API error:", error);
    return NextResponse.json(
      { products: [], categories: [], overall: { total14d: 0, avg7d: 0, avg14d: 0, productCount: 0 }, missingDates: [] },
      { status: 503 }
    );
  }
}
