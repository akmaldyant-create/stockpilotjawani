import { NextRequest, NextResponse } from "next/server";
import { canScanPacking } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { resolveReturnLookup } from "@/lib/rts-single-lookup";

/**
 * GET /api/returns/lookup?resi=X
 * Cek PendingReturn, lalu OutboundOrder. Kalau resi Mengantar belum ada di
 * PendingReturn, tanya langsung ke Mengantar lewat tracking_id.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireRole(canScanPacking);
    if (auth.response) return auth.response;

    const result = await resolveReturnLookup({
      resiRaw: new URL(request.url).searchParams.get("resi") ?? "",
      access: auth.access,
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("Return lookup error:", error);
    return NextResponse.json({ error: "Lookup gagal" }, { status: 500 });
  }
}
