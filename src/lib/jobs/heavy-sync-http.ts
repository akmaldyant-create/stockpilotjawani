import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAccess as realGetAccess, type AccessSession } from "@/lib/access";
import {
  enqueueInputMengantarPull,
  enqueueMengantarPickupSync,
  enqueueScalevSync,
  ScalevSyncBusyError,
} from "@/lib/jobs/run-heavy-sync";
import { sanitizeJobError } from "@/lib/jobs/types";
import { ScalevSyncDateError, resolveScalevSyncDate } from "@/lib/scalev-sync-date";

export function isCronAuthorized(req: { headers: { get(name: string): string | null } }): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.get("authorization");
  if (!auth) return false;
  const a = createHash("sha256").update(auth).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

type EnqueueResult = { id: string };

export type HeavySyncHttpDeps = {
  getAccess: () => Promise<AccessSession | null>;
  isCronAuthorized: (req: { headers: { get(name: string): string | null } }) => boolean;
  enqueuePull: typeof enqueueInputMengantarPull;
  enqueueScalev: typeof enqueueScalevSync;
  enqueueMengantar: typeof enqueueMengantarPickupSync;
};

const liveDeps: HeavySyncHttpDeps = {
  getAccess: realGetAccess,
  isCronAuthorized,
  enqueuePull: enqueueInputMengantarPull,
  enqueueScalev: enqueueScalevSync,
  enqueueMengantar: enqueueMengantarPickupSync,
};

function failed(label: string, error: unknown): NextResponse {
  console.error(label, sanitizeJobError(error));
  return NextResponse.json(
    { error: `${label} ${sanitizeJobError(error)}` },
    { status: 500 },
  );
}

export async function handleInputMengantarPullPost(deps: HeavySyncHttpDeps = liveDeps): Promise<NextResponse> {
  const access = await deps.getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const job = await deps.enqueuePull({ trigger: "MANUAL", triggeredById: access.userId });
    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (error) {
    return failed("Tarik order gagal:", error);
  }
}

function scalevDate(dateParam: string | null): NextResponse | null {
  try {
    resolveScalevSyncDate(dateParam);
    return null;
  } catch (error) {
    if (error instanceof ScalevSyncDateError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return failed("Sync gagal:", error);
  }
}

async function startScalev(
  dateParam: string | null,
  trigger: "MANUAL" | "CRON",
  triggeredById: string | null,
  deps: HeavySyncHttpDeps,
): Promise<NextResponse> {
  const invalid = scalevDate(dateParam);
  if (invalid) return invalid;
  try {
    const job: EnqueueResult = await deps.enqueueScalev({ trigger, triggeredById, dateParam });
    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (error) {
    if (error instanceof ScalevSyncBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return failed("Sync gagal:", error);
  }
}

export async function handleScalevSyncGet(request: NextRequest, deps: HeavySyncHttpDeps = liveDeps): Promise<NextResponse> {
  if (!deps.isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return startScalev(request.nextUrl.searchParams.get("date"), "CRON", null, deps);
}

export async function handleScalevSyncPost(request: NextRequest, deps: HeavySyncHttpDeps = liveDeps): Promise<NextResponse> {
  const access = await deps.getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const dateParam = typeof body.date === "string" ? body.date.trim() : null;
  return startScalev(dateParam, "MANUAL", access.userId, deps);
}

function mengantarEnvError(): NextResponse | null {
  if (process.env.MENGANTAR_API_KEY && process.env.MENGANTAR_BASE_URL) return null;
  return NextResponse.json(
    { error: "Sync gagal: Mengantar API key/base URL belum di-set di env" },
    { status: 500 },
  );
}

export async function handleMengantarSyncGet(request: NextRequest, deps: HeavySyncHttpDeps = liveDeps): Promise<NextResponse> {
  if (!deps.isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const blocked = mengantarEnvError();
  if (blocked) return blocked;
  try {
    const job = await deps.enqueueMengantar({ trigger: "CRON", triggeredById: null });
    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (error) {
    return failed("Sync gagal:", error);
  }
}

export async function handleMengantarSyncPost(deps: HeavySyncHttpDeps = liveDeps): Promise<NextResponse> {
  const access = await deps.getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const blocked = mengantarEnvError();
  if (blocked) return blocked;
  try {
    const job = await deps.enqueueMengantar({ trigger: "MANUAL", triggeredById: access.userId });
    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (error) {
    return failed("Sync gagal:", error);
  }
}
