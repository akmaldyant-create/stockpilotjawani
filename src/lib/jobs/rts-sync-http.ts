import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/server-api-auth";
import { sanitizeJobError } from "@/lib/jobs/types";
import type { SyncOpts } from "@/lib/rts-sync";

export type RtsSyncHttpDeps = {
  requireUserId: () => Promise<{ userId: string } | { response: NextResponse }>;
  enqueueRtsSync: (input: {
    trigger: "MANUAL" | "CRON";
    triggeredById: string | null;
    opts: SyncOpts;
  }) => Promise<{ id: string }>;
  isCronAuthorized?: (req: { headers: { get(name: string): string | null } }) => boolean;
};

export function parseRtsSyncOpts(req: NextRequest): SyncOpts {
  const { searchParams } = new URL(req.url);
  const backfill = searchParams.get("backfill") === "1";
  const dryRun = searchParams.get("dryRun") === "1";
  const freshHoursRaw = searchParams.get("freshHours");
  const parsedFreshHours = freshHoursRaw ? Number.parseInt(freshHoursRaw, 10) : Number.NaN;
  const freshHours = Number.isFinite(parsedFreshHours) ? Math.max(1, parsedFreshHours) : undefined;
  return { backfill, freshHours, dryRun };
}

function missingEnvResponse(): NextResponse | null {
  if (process.env.MENGANTAR_API_KEY && process.env.MENGANTAR_BASE_URL) return null;
  return NextResponse.json(
    { error: "Sync gagal: Mengantar API key/base URL belum di-set di env" },
    { status: 500 },
  );
}

export async function handleRtsSyncPost(request: NextRequest, deps: RtsSyncHttpDeps): Promise<NextResponse> {
  const blocked = missingEnvResponse();
  if (blocked) return blocked;
  const auth = await deps.requireUserId();
  if ("response" in auth) return auth.response;
  try {
    const job = await deps.enqueueRtsSync({
      trigger: "MANUAL",
      triggeredById: auth.userId,
      opts: parseRtsSyncOpts(request),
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

export async function handleRtsSyncGet(request: NextRequest, deps: RtsSyncHttpDeps): Promise<NextResponse> {
  const checkCron = deps.isCronAuthorized ?? isCronAuthorized;
  if (!checkCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const blocked = missingEnvResponse();
  if (blocked) return blocked;
  try {
    const job = await deps.enqueueRtsSync({
      trigger: "CRON",
      triggeredById: null,
      opts: parseRtsSyncOpts(request),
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
