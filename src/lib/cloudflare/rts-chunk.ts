import type { PrismaClient } from "@prisma/client";
import { fetchMengantarChunk } from "@/lib/mengantar-fetch-chunk";
import { MENGANTAR_MAX_PAGE_SIZE, type FetchStoppedBy } from "@/lib/mengantar-fetch";
import { indexScalevMappings } from "@/lib/rts-courier-rules";
import {
  absorbRtsOrders,
  emptyRtsStats,
  emptyWould,
  finalizeRtsDeletes,
  publishSkippedSummary,
  type RtsOrder,
  type RtsRunStats,
  type RtsWould,
} from "@/lib/rts-sync-apply";
import {
  CREATE_MAX_RTS_AGE_DAYS,
  DEFAULT_BACKFILL_CUTOFF,
  DEFAULT_FRESH_HOURS,
  RTS_MAX_PAGES,
  RTS_PAGES_PER_CHUNK,
} from "@/lib/rts-sync";
import { INTERNAL_JOB_PROGRESS_KEY } from "@/lib/jobs/internal-progress";
import { markJobSucceeded, readJob, touchJob, updateProgress } from "@/lib/jobs/sync-job";
import { prisma } from "@/lib/prisma";

/** Di bawah cpu_ms 300s. Satu chunk, bukan seluruh tarikan. */
const RTS_STEP_DEADLINE_MS = 240_000;

export interface RtsChunkOutput {
  cursor: string | null;
  done: boolean;
}

export function toRtsStepOutput(cursor: string | null, done: boolean): RtsChunkOutput {
  return { cursor, done };
}

type PodOrder = { courier?: string; pod_code?: string; status?: string };

interface Continuation {
  requestOrdinal: number;
  pages: number;
  kept: number;
  seen: string[];
  seenCursors: string[];
  draftResis: string[];
  unmappedNames: string[];
  skippedPodOrders: PodOrder[];
  stats: RtsRunStats;
  would: RtsWould;
  backfill: boolean;
  dryRun: boolean;
  freshHours: number;
  freshCutoffMs: number;
  backfillCutoff: string;
  endDate: string;
  rtsAgeCutoff: string;
  t0: number;
}

function flagsOf(progress: Record<string, unknown>, now: number): Pick<Continuation, "backfill" | "dryRun" | "freshHours" | "freshCutoffMs" | "backfillCutoff" | "endDate" | "rtsAgeCutoff" | "t0"> {
  const backfill = progress.backfill === true;
  const dryRun = progress.dryRun === true;
  const freshHours = typeof progress.freshHours === "number" ? progress.freshHours : DEFAULT_FRESH_HOURS;
  return {
    backfill,
    dryRun,
    freshHours,
    freshCutoffMs: backfill ? 0 : now - freshHours * 3600 * 1000,
    backfillCutoff: DEFAULT_BACKFILL_CUTOFF.toISOString(),
    endDate: new Date(now).toISOString(),
    rtsAgeCutoff: new Date(now - CREATE_MAX_RTS_AGE_DAYS * 86400 * 1000).toISOString(),
    t0: now,
  };
}

function initContinuation(progress: Record<string, unknown>): Continuation {
  const now = Date.now();
  const flags = flagsOf(progress, now);
  return {
    requestOrdinal: 0,
    pages: 0,
    kept: 0,
    seen: [],
    seenCursors: [],
    draftResis: [],
    unmappedNames: [],
    skippedPodOrders: [],
    stats: emptyRtsStats(flags.backfill ? "backfill" : "incremental", flags.freshHours),
    would: emptyWould(),
    ...flags,
  };
}

function restoreContinuation(progress: Record<string, unknown>): Continuation | null {
  const raw = progress[INTERNAL_JOB_PROGRESS_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Continuation;
  if (!row.stats || !Array.isArray(row.seen)) return null;
  return row;
}

function snapshot(stats: RtsRunStats): RtsRunStats {
  return JSON.parse(JSON.stringify(stats)) as RtsRunStats;
}

async function pingHealthcheck(stats: RtsRunStats & { dryRun?: boolean }): Promise<void> {
  const url = process.env.HEALTHCHECK_RETURNS_URL;
  if (!url || stats.dryRun || !stats.fetchComplete) return;
  await fetch(url).catch(() => undefined);
}

/**
 * Satu chunk 20 halaman. Output step hanya cursor + done (jauh di bawah 1 MiB).
 * Daftar resi lintas chunk disimpan di progress internal, bukan di hasil step.
 */
export async function runRtsChunk(args: {
  jobId: string;
  cursor: string | null;
  /** Tutup job dengan data yang sudah terkumpul. Dipakai saat anggaran step habis. */
  finish?: boolean;
}): Promise<RtsChunkOutput> {
  const job = await readJob(args.jobId);
  if (!job || job.status !== "RUNNING") return toRtsStepOutput(null, true);

  const apiKey = process.env.MENGANTAR_API_KEY;
  const baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) {
    throw new Error("Mengantar API key/base URL belum di-set di env");
  }

  const db = prisma as PrismaClient;
  const progress = job.progress;
  const cont = restoreContinuation(progress) ?? initContinuation(progress);
  const seen = new Set(cont.seen);
  const seenCursors = new Set(cont.seenCursors);
  const draftResis = new Set(cont.draftResis);
  const unmappedNames = new Set(cont.unmappedNames);
  const skippedPodOrders = [...cont.skippedPodOrders];
  const stats = cont.stats;
  const would = cont.would;
  const isBackfill = cont.backfill;
  const rtsAgeCutoff = new Date(cont.rtsAgeCutoff);

  const [savedMappings, warehouses] = await Promise.all([
    db.scalevMapping.findMany({ include: { product: { select: { id: true, sku: true } } } }),
    db.warehouse.findMany({ where: { isActive: true } }),
  ]);
  const mappingLookup = indexScalevMappings(savedMappings);
  const warehouseByName = new Map(warehouses.map((row) => [row.name, row.id]));

  let pages = cont.pages;
  let kept = cont.kept;
  let requestOrdinal = cont.requestOrdinal;
  let stoppedBy: FetchStoppedBy = "empty";
  let fetchComplete = false;
  let closed = false;
  let nextCursor: string | null = null;

  if (pages >= RTS_MAX_PAGES || args.finish) {
    if (pages >= RTS_MAX_PAGES) stoppedBy = "maxpages";
  } else {
    const remainingPages = RTS_MAX_PAGES - pages;
    const chunk = await fetchMengantarChunk<RtsOrder>({
      baseUrl,
      apiKey,
      category: "rts",
      ...(isBackfill
        ? { startDate: new Date(cont.backfillCutoff), endDate: new Date(cont.endDate) }
        : {}),
      size: MENGANTAR_MAX_PAGE_SIZE,
      deadlineMs: RTS_STEP_DEADLINE_MS,
      maxPages: remainingPages,
      pageLimit: Math.min(RTS_PAGES_PER_CHUNK, remainingPages),
      cursor: args.cursor ?? undefined,
      seen,
      seenCursors,
      requestOrdinal,
      onPage: () => touchJob(args.jobId),
    });
    requestOrdinal = chunk.requestOrdinal;
    pages += chunk.stats.pages;
    kept += chunk.orders.length;
    stats.pages = pages;
    stats.fetched = kept;
    stats.unique = kept;
    stats.stoppedBy = chunk.stats.stoppedBy;
    if (chunk.orders.length > 0) {
      await absorbRtsOrders({
        orders: chunk.orders,
        db,
        stats,
        mappingLookup,
        warehouseByName,
        unmappedNames,
        skippedPodOrders,
        draftResis,
        isBackfill,
        freshCutoffMs: cont.freshCutoffMs,
        dryRun: cont.dryRun,
        rtsAgeCutoff,
        would,
      });
    }
    publishSkippedSummary(stats, skippedPodOrders);
    if (!chunk.nextCursor) {
      stoppedBy = chunk.stats.stoppedBy;
      fetchComplete = chunk.fetchComplete;
      closed = true;
    } else {
      nextCursor = chunk.nextCursor;
    }
  }

  if (!closed) {
    fetchComplete = false;
    if (pages >= RTS_MAX_PAGES) stoppedBy = "maxpages";
    else if (!nextCursor) stoppedBy = "deadline";
  }

  stats.pages = pages;
  stats.fetched = kept;
  stats.unique = kept;
  stats.fetchComplete = fetchComplete;
  stats.stoppedBy = stoppedBy;
  publishSkippedSummary(stats, skippedPodOrders);
  await updateProgress(args.jobId, snapshot(stats));

  const done = nextCursor == null;
  if (!done) {
    const next: Continuation = {
      ...cont,
      requestOrdinal,
      pages,
      kept,
      seen: [...seen],
      seenCursors: [...seenCursors],
      draftResis: [...draftResis],
      unmappedNames: [...unmappedNames],
      skippedPodOrders,
      stats,
      would,
    };
    await updateProgress(args.jobId, { [INTERNAL_JOB_PROGRESS_KEY]: next });
    return toRtsStepOutput(nextCursor, false);
  }

  await finalizeRtsDeletes({
    db,
    stats,
    draftResis,
    fetchComplete,
    isBackfill,
    rtsAgeCutoff,
    dryRun: cont.dryRun,
    would,
  });

  const result = cont.dryRun
    ? {
        ...stats,
        dryRun: true as const,
        wouldCreate: would.create,
        wouldFullUpdate: would.fullUpdate,
        wouldClaimUpdate: would.claimUpdate,
        wouldTouch: would.touch,
        wouldDelete: would.delete,
        wouldDeleteResis: would.deleteResis,
        wouldDeleteResiScopes: would.deleteResiScopes,
        toCreateResis: would.createResis,
        toCreateResiScopes: would.createResiScopes,
      }
    : stats;

  if (!cont.dryRun) {
    await db.mengantarSyncState.upsert({
      where: { key: "returns_sync_last_run" },
      create: { key: "returns_sync_last_run", value: JSON.stringify(stats) },
      update: { value: JSON.stringify(stats) },
    }).catch((error) => console.error("[rts-sync] gagal tulis marker:", error instanceof Error ? error.message : "unknown"));
  }

  await markJobSucceeded(args.jobId, result);
  await pingHealthcheck(result);
  console.log(`[rts-sync] chunk selesai complete=${stats.fetchComplete} pages=${stats.pages} stoppedBy=${stats.stoppedBy}`);
  return toRtsStepOutput(null, true);
}
