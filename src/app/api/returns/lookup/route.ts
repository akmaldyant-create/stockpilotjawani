import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { resolveReturnLookup } from "@/lib/rts-single-lookup";

/**
 * GET /api/returns/lookup?resi=X
 * Cek PendingReturn, lalu OutboundOrder. Kalau resi Mengantar belum ada di
 * PendingReturn, tanya langsung ke Mengantar lewat tracking_id.
 */
export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const result = await resolveReturnLookup({
      resiRaw: new URL(request.url).searchParams.get("resi") ?? "",
      access,
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("Return lookup error:", error);
    return NextResponse.json({ error: "Lookup gagal" }, { status: 500 });
  }
}
