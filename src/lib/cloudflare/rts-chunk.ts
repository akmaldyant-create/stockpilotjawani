import type { PrismaClient } from "@prisma/client";
import { fetchMengantarChunk } from "@/lib/mengantar-fetch-chunk";
import { MENGANTAR_MAX_PAGE_SIZE, type FetchStoppedBy } from "@/lib/mengantar-fetch";
import { INTERNAL_JOB_PROGRESS_KEY } from "@/lib/jobs/internal-progress";
import { markJobSucceeded, readJob, touchJob, updateProgress } from "@/lib/jobs/sync-job";
import { sanitizeJobError, type SyncJobStore } from "@/lib/jobs/types";
import { prisma } from "@/lib/prisma";
import type { RtsOrder, RtsRunStats } from "@/lib/rts-sync-apply";
import {
  RTS_MAX_PAGES,
  RTS_PAGES_PER_CHUNK,
  openRtsWindow,
} from "@/lib/rts-sync";
import {
  absorbRtsPass,
  applyScratchParts,
  captureScratchCursor,
  continuationFromPass,
  createRtsPass,
  deleteRtsScratch,
  finalizeRtsPass,
  loadRtsLookups,
  loadRtsScratch,
  noteScratchTail,
  passFromContinuation,
  readContinuation,
  saveRtsScratch,
  scratchDelta,
  sealRtsPass,
  type RtsPass,
} from "@/lib/rts-sync-pass";

/** Di bawah cpu_ms 300s. Satu chunk, bukan seluruh tarikan. */
const RTS_STEP_DEADLINE_MS = 240_000;

export interface RtsChunkOutput {
  cursor: string | null;
  done: boolean;
}

export function toRtsStepOutput(cursor: string | null, done: boolean): RtsChunkOutput {
  return { cursor, done };
}

function snapshot(stats: RtsRunStats): RtsRunStats {
  return JSON.parse(JSON.stringify(stats)) as RtsRunStats;
}

async function pingHealthcheck(stats: RtsRunStats & { dryRun?: boolean }): Promise<void> {
  const url = process.env.HEALTHCHECK_RETURNS_URL;
  if (!url || stats.dryRun || !stats.fetchComplete) return;
  await fetch(url).catch(() => undefined);
}

function passFromJob(progress: Record<string, unknown>, parts: Parameters<typeof passFromContinuation>[1]): RtsPass {
  const saved = readContinuation(progress);
  if (saved) return passFromContinuation(saved, parts);
  const freshHours = typeof progress.freshHours === "number" ? progress.freshHours : undefined;
  const pass = createRtsPass({
    ...openRtsWindow({
      backfill: progress.backfill === true,
      freshHours,
    }),
    dryRun: progress.dryRun === true,
  });
  applyScratchParts(pass, parts);
  return pass;
}

/**
 * Satu chunk 20 halaman. Output step hanya cursor + done.
 * Daftar resi lintas chunk disimpan di MengantarSyncState (kunci rts-scratch),
 * bukan di progress._cf, supaya backfill tidak menulis ulang ribuan id tiap chunk.
 * finalizeRtsDeletes tetap memakai himpunan resi yang sama.
 */
export async function runRtsChunk(args: {
  jobId: string;
  cursor: string | null;
  /** Tutup job dengan data yang sudah terkumpul. Dipakai saat anggaran step habis. */
  finish?: boolean;
  store?: SyncJobStore;
  db?: PrismaClient;
  /** Hanya untuk tes. Produksi memakai RTS_PAGES_PER_CHUNK. */
  pagesPerChunk?: number;
}): Promise<RtsChunkOutput> {
  const store = args.store;
  const job = await readJob(args.jobId, store);
  if (!job || job.status !== "RUNNING") {
    const db = args.db ?? prisma;
    await deleteRtsScratch(db, args.jobId).catch((error) => {
      console.error("[rts-sync] gagal hapus scratch:", sanitizeJobError(error));
    });
    return toRtsStepOutput(null, true);
  }

  const apiKey = process.env.MENGANTAR_API_KEY;
  const baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) {
    throw new Error("Mengantar API key/base URL belum di-set di env");
  }

  const db = args.db ?? prisma;
  const loaded = await loadRtsScratch(db, args.jobId);
  const pass = passFromJob(job.progress, loaded.parts);
  noteScratchTail(pass, loaded.nextIndex);
  const lookups = await loadRtsLookups(db);
  const pageLimit = Math.max(1, args.pagesPerChunk ?? RTS_PAGES_PER_CHUNK);

  let stoppedBy: FetchStoppedBy = "empty";
  let fetchComplete = false;
  let closed = false;
  let nextCursor: string | null = null;
  const before = captureScratchCursor(pass);

  if (pass.pages >= RTS_MAX_PAGES || args.finish) {
    if (pass.pages >= RTS_MAX_PAGES) stoppedBy = "maxpages";
  } else {
    const remainingPages = RTS_MAX_PAGES - pass.pages;
    const chunk = await fetchMengantarChunk<RtsOrder>({
      baseUrl,
      apiKey,
      category: "rts",
      ...(pass.backfill ? { startDate: pass.backfillCutoff, endDate: pass.endDate } : {}),
      size: MENGANTAR_MAX_PAGE_SIZE,
      deadlineMs: RTS_STEP_DEADLINE_MS,
      maxPages: remainingPages,
      pageLimit: Math.min(pageLimit, remainingPages),
      cursor: args.cursor ?? undefined,
      seen: pass.seen,
      seenCursors: pass.seenCursors,
      requestOrdinal: pass.requestOrdinal,
      onPage: () => touchJob(args.jobId, store),
    });
    pass.requestOrdinal = chunk.requestOrdinal;
    pass.pages += chunk.stats.pages;
    pass.kept += chunk.orders.length;
    pass.stats.pages = pass.pages;
    pass.stats.fetched = pass.kept;
    pass.stats.unique = pass.kept;
    pass.stats.stoppedBy = chunk.stats.stoppedBy;
    await absorbRtsPass(pass, db, chunk.orders, lookups);
    const delta = scratchDelta(before, pass);
    if (delta) {
      await saveRtsScratch(db, args.jobId, pass.scratchParts, delta);
      pass.scratchParts += 1;
    }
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
    if (pass.pages >= RTS_MAX_PAGES) stoppedBy = "maxpages";
    else if (!nextCursor) stoppedBy = "deadline";
  }

  sealRtsPass(pass, fetchComplete, stoppedBy);
  await updateProgress(args.jobId, snapshot(pass.stats), store);

  const done = nextCursor == null;
  if (!done) {
    await updateProgress(args.jobId, { [INTERNAL_JOB_PROGRESS_KEY]: continuationFromPass(pass) }, store);
    return toRtsStepOutput(nextCursor, false);
  }

  const result = await finalizeRtsPass(pass, db);
  await markJobSucceeded(args.jobId, result, store);
  await deleteRtsScratch(db, args.jobId).catch((error) => {
    console.error("[rts-sync] gagal hapus scratch:", sanitizeJobError(error));
  });
  await pingHealthcheck(result);
  console.log(`[rts-sync] chunk selesai complete=${pass.stats.fetchComplete} pages=${pass.stats.pages} stoppedBy=${pass.stats.stoppedBy}`);
  return toRtsStepOutput(null, true);
}
