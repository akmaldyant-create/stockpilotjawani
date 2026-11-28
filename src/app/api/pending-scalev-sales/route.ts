import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

// GET: returns aggregated counts of pending scalev sales per itemName.
// Used by /mapping page to show "X row pending" badge next to each unmapped item,
// so user knows how much historical data will auto-import when they create the mapping.
export async function GET() {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/pending-scalev-sales", "GET");
    if (auth.response) return auth.response;
    const grouped = await prisma.pendingScalevSale.groupBy({
      by: ["itemName"],
      _count: { _all: true },
      _sum: { quantity: true },
    });

    // Key by lowercased+trimmed itemName so client lookup is case-insensitive.
    const result: Record<string, { rows: number; totalQty: number; original: string }> = {};
    for (const g of grouped) {
      const key = g.itemName.toLowerCase().trim();
      // If multiple original casings exist, accumulate.
      const existing = result[key];
      if (existing) {
        existing.rows += g._count._all;
        existing.totalQty += g._sum.quantity ?? 0;
      } else {
        result[key] = {
          rows: g._count._all,
          totalQty: g._sum.quantity ?? 0,
          original: g.itemName,
        };
      }
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("pending-scalev-sales GET error:", error);
    return NextResponse.json({}, { status: 503 });
  }
}
