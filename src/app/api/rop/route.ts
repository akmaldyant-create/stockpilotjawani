import { NextRequest, NextResponse } from "next/server";
import { getCachedRopSnapshot, sanitizeRopForRole } from "@/domains/rop/rop-cache";
import { getAccess } from "@/lib/access";
import { canAccessPath, effectiveFeatures } from "@/lib/features";

export const maxDuration = 10;
// Jangan memakai ISR/revalidate di route terproteksi: di Workers + OpenNext,
// error saat build/revalidasi tanpa cookie bisa tersimpan di R2 cache.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const features = effectiveFeatures(access.role, access.allowedFeatures);
    if (!canAccessPath(features, "/api/rop", "GET")) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const bypassGacorCache = request.nextUrl.searchParams.has("refresh");
    const snapshot = await getCachedRopSnapshot({ forceRefresh: bypassGacorCache });
    const canReadCost =
      access.role !== "STOCK_VIEWER" && access.role !== "WAREHOUSE_STAFF";

    return NextResponse.json(sanitizeRopForRole(snapshot, canReadCost), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("ROP API error:", error);
    return NextResponse.json(
      { error: "Database connection failed" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
