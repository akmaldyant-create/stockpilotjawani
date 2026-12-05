import { NextRequest, NextResponse } from "next/server";
import { getCachedInventoryHealth } from "@/domains/inventory-health/health-cache";
import type { HealthRangeDays } from "@/domains/inventory-health/types";
import { getAccess } from "@/lib/access";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { canViewCost } from "@/lib/roles";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

const ALLOWED_RANGES = new Set<HealthRangeDays>([14, 30, 60, 90]);

function parseRange(raw: string | null): HealthRangeDays {
  const num = Number(raw);
  if (ALLOWED_RANGES.has(num as HealthRangeDays)) {
    return num as HealthRangeDays;
  }
  return 30;
}

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    if (!canViewCost(access)) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const features = effectiveFeatures(access, access.allowedFeatures);
    if (!canAccessPath(features, "/api/inventory-health", "GET")) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const rangeDays = parseRange(request.nextUrl.searchParams.get("range"));
    const warehouseId = request.nextUrl.searchParams.get("warehouseId");
    const forceRefresh = request.nextUrl.searchParams.has("refresh");

    const data = await getCachedInventoryHealth({
      rangeDays,
      warehouseId,
      forceRefresh,
    });

    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Inventory health API error:", error);
    return NextResponse.json(
      { error: "Gagal memuat data Kesehatan Stok" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
