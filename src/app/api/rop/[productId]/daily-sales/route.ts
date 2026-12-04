import { NextRequest, NextResponse } from "next/server";
import { currentWibMidnightUtc } from "@/domains/rop/calculate-rop";
import { buildDailySalesSeries } from "@/domains/rop/daily-sales-series";
import { getAccess } from "@/lib/access";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { prisma } from "@/lib/prisma";

export const maxDuration = 10;
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ productId: string }> },
) {
  try {
    const access = await getAccess();
    if (!access) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const features = effectiveFeatures(access, access.allowedFeatures);
    if (!canAccessPath(features, "/api/rop", "GET")) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const { productId } = await params;
    const trimmedId = typeof productId === "string" ? productId.trim() : "";
    if (!trimmedId) {
      return NextResponse.json(
        { error: "Product ID wajib diisi" },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const today = currentWibMidnightUtc();
    const thirtyDaysAgo = new Date(today);
    thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30);

    const rows = await prisma.dailySales.findMany({
      where: {
        productId: trimmedId,
        date: { gte: thirtyDaysAgo, lt: today },
      },
      select: { date: true, quantity: true },
    });

    const days = buildDailySalesSeries(rows, today, 30);

    return NextResponse.json(
      { productId: trimmedId, days },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("ROP daily sales API error:", error);
    return NextResponse.json(
      { error: "Gagal memuat data penjualan harian" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
