import { NextRequest, NextResponse } from "next/server";
import { canViewCost } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { loadSupplierPerformance } from "@/lib/supplier-performance-load";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireRole(canViewCost);
    if (auth.response) return auth.response;

    const range = request.nextUrl.searchParams.get("range");
    const rows =
      range === "90d"
        ? await loadSupplierPerformance({ days: 90 })
        : await loadSupplierPerformance();
    return NextResponse.json(rows);
  } catch (error) {
    console.error("suppliers/performance GET error:", error);
    return NextResponse.json({ error: "Gagal memuat performa supplier" }, { status: 500 });
  }
}
