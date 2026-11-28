import { NextRequest, NextResponse } from "next/server";
import { canScanPacking } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { enqueueRtsSync } from "@/lib/jobs/run-rts-job";
import { sanitizeJobError } from "@/lib/jobs/types";
import type { SyncOpts } from "@/lib/rts-sync";

export const maxDuration = 300;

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
  const freshHours = freshHoursRaw ? Math.max(1, parseInt(freshHoursRaw, 10)) : undefined;
  return { backfill, freshHours, dryRun };
}

function missingEnvResponse(): NextResponse | null {
  if (process.env.MENGANTAR_API_KEY && process.env.MENGANTAR_BASE_URL) return null;
  return NextResponse.json(
    { error: "Sync gagal: Mengantar API key/base URL belum di-set di env" },
    { status: 500 },
  );
}

export async function POST(request: NextRequest) {
  const blocked = missingEnvResponse();
  if (blocked) return blocked;
  const auth = await requireRole(canScanPacking);
  if (auth.response) return auth.response;
  const { access } = auth;
  try {
    const job = await enqueueRtsSync({
      trigger: "MANUAL",
      triggeredById: access.userId,
      opts: parseSyncOpts(request),
    });
    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (error) {
    console.error("Mengantar RTS sync error:", sanitizeJobError(error));
    return NextResponse.json(
      { error: "Sync gagal: " + sanitizeJobError(error) },
      { status: 500 },
    );
  }
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const blocked = missingEnvResponse();
  if (blocked) return blocked;
  try {
    const job = await enqueueRtsSync({
      trigger: "CRON",
      triggeredById: null,
      opts: parseSyncOpts(request),
    });
    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (error) {
    console.error("Mengantar RTS sync error:", sanitizeJobError(error));
    return NextResponse.json(
      { error: "Sync gagal: " + sanitizeJobError(error) },
      { status: 500 },
    );
  }
}
