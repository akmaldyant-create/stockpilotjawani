import { NextRequest, NextResponse } from "next/server";
import { doSync, type SyncOpts } from "@/lib/rts-sync";
import { canScanPacking } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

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
  const dryRun = searchParams.get("dryRun") === "1";
  const freshHoursRaw = searchParams.get("freshHours");
  const freshHours = freshHoursRaw ? Math.max(1, parseInt(freshHoursRaw)) : undefined;
  return { backfill, freshHours, dryRun };
}

// Dead-man's-switch: ping HEALTHCHECK_RETURNS_URL cuma kalau run beneran LENGKAP
// (bukan dryRun/parsial). External monitor (healthchecks.io dll) alert kalau ping ga
// datang dalam window — nangkep silent-500 & cron-ga-fire yang bypass alert in-process.
async function pingHealthcheck(stats: Awaited<ReturnType<typeof doSync>>): Promise<void> {
  const url = process.env.HEALTHCHECK_RETURNS_URL;
  if (url && !("dryRun" in stats) && stats.fetchComplete) {
    await fetch(url).catch(() => {});
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canScanPacking);
  if (auth.response) return auth.response;

  try {
    const stats = await doSync(parseSyncOpts(request));
    await pingHealthcheck(stats);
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
    await pingHealthcheck(stats);
    return NextResponse.json({ success: true, ...stats });
  } catch (error) {
    console.error("Mengantar RTS sync error:", error);
    return NextResponse.json(
      { error: "Sync gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}
