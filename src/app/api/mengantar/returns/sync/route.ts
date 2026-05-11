import { NextRequest, NextResponse } from "next/server";
import { doSync, type SyncOpts } from "@/lib/rts-sync";

export const maxDuration = 300;

// Bearer auth untuk cron dari Vercel (CRON_SECRET). Manual trigger UI pakai POST tanpa auth check.
function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const auth = req.headers.get("authorization");
  return auth === `Bearer ${secret}`;
}

function parseSyncOpts(req: NextRequest): SyncOpts {
  const { searchParams } = new URL(req.url);
  const backfill = searchParams.get("backfill") === "1";
  const freshHoursRaw = searchParams.get("freshHours");
  const freshHours = freshHoursRaw ? Math.max(1, parseInt(freshHoursRaw)) : undefined;
  return { backfill, freshHours };
}

export async function POST(request: NextRequest) {
  try {
    const stats = await doSync(parseSyncOpts(request));
    return NextResponse.json({ success: true, ...stats });
  } catch (error) {
    console.error("Mengantar RTS sync error:", error);
    return NextResponse.json(
      { error: "Sync gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

// GET handler dipakai sama Vercel Cron (default trigger pake GET). Auth via CRON_SECRET.
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const stats = await doSync(parseSyncOpts(request));
    return NextResponse.json({ success: true, ...stats });
  } catch (error) {
    console.error("Mengantar RTS sync error:", error);
    return NextResponse.json(
      { error: "Sync gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}
