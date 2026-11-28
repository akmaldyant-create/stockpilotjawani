import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

// GET: returns aggregated counts of pending Shopee orders per skuInduk|namaVariasi.
// Used by /mapping page to show "X row pending" badge next to each unmapped Shopee item.
export async function GET() {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/pending-shopee-orders", "GET");
    if (auth.response) return auth.response;
    const grouped = await prisma.pendingShopeeOrder.groupBy({
      by: ["skuInduk", "namaVariasi"],
      _count: { _all: true },
      _sum: { quantity: true },
    });

    // Key by lowercased "skuInduk|namaVariasi" for case-insensitive client lookup.
    const result: Record<string, { rows: number; totalQty: number }> = {};
    for (const g of grouped) {
      const key = `${g.skuInduk.toLowerCase().trim()}|${g.namaVariasi.toLowerCase().trim()}`;
      const existing = result[key];
      if (existing) {
        existing.rows += g._count._all;
        existing.totalQty += g._sum.quantity ?? 0;
      } else {
        result[key] = {
          rows: g._count._all,
          totalQty: g._sum.quantity ?? 0,
        };
      }
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("pending-shopee-orders GET error:", error);
    return NextResponse.json({}, { status: 503 });
  }
}
