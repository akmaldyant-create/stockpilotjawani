import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fetchMengantarChunk } from "@/lib/mengantar-fetch-chunk";
import { MENGANTAR_MAX_PAGE_SIZE, type FetchStoppedBy } from "@/lib/mengantar-fetch";
import {
  absorbRtsPass,
  createRtsPass,
  finalizeRtsPass,
  loadRtsLookups,
  sealRtsPass,
} from "@/lib/rts-sync-pass";
import type { RtsOrder, RtsRunStats } from "@/lib/rts-sync-apply";

export { RTS_RANGE_DAYS, shouldDeleteMissingReturns } from "@/lib/rts-sync-policy";

export const RTS_PAGES_PER_CHUNK = 20;
const RTS_FETCH_DEADLINE_MS = 270_000;
export const RTS_MAX_PAGES = 2000;

// Sync harian: category=rts tanpa dateRange (cursor, size 100), 20 halaman per chunk.
// Backfill mengirim startDate = backfillCutoff sampai sekarang, tanpa dipotong 30 hari.
// Deadline fetch 270s, di bawah maxDuration route 300s. fetchComplete hanya kalau cursor habis.
// Auto-delete PendingReturn tetap mati.

export const DEFAULT_BACKFILL_CUTOFF = new Date("2026-03-01T00:00:00.000Z");

// Window untuk daily incremental: hanya upsert resi dengan lastStatusChange dalam 48 jam terakhir.
// Resi yang masih di pipeline RTS tapi tidak update >48h hanya disentuh syncedAt-nya (cheap update).
export const DEFAULT_FRESH_HOURS = 48;

// Anti-flood backlog: full-scan antrian RTS narik RIBUAN paket — per audit antrian, ~87%
// di antaranya jadi RTS > 60 hari lalu (kemungkinan besar sudah ditangani manual di gudang,
// cuma tidak pernah di-scan di StockPilot). Cuma BIKIN PendingReturn baru buat paket yang
// jadi RTS dalam window ini — yang beneran masih actionable buat di-scan. Gate di TANGGAL RTS
// (arrivedAt), bukan createdAt (createdAt = sumbu yang salah, itu root cause bug aslinya).
// Berlaku di semua mode (termasuk backfill) — discovery tetap full, create-nya yang dijaga.
// Row yang SUDAH ada di DB tidak terpengaruh gate ini (lifecycle-nya jalan seperti biasa).
// Jalur scan satu resi (rts-single-lookup) TIDAK memakai gate ini.
export const CREATE_MAX_RTS_AGE_DAYS = 30;

export interface SyncOpts {
  /** Backfill mode: upsert SEMUA resi tanpa filter freshHours. Default false (incremental). */
  backfill?: boolean;
  /** Window jam untuk dianggap "fresh" (perlu re-upsert). Default 48 jam. Diabaikan kalau backfill=true. */
  freshHours?: number;
  /** Awal tarikan backfill. Default 2026-03-01. Mac Mini mengirim 2026-04-01.
   *  Tidak dipakai mode harian, dan tidak pernah dinaikkan ke now-30 hari. */
  backfillCutoff?: Date;
  /** Dry run: fetch + hitung partition tapi TIDAK menulis/menghapus apa pun. */
  dryRun?: boolean;
  /** Pengganti klien DB. Hanya untuk unit test. */
  db?: PrismaClient;
  /** Halaman per chunk. Default 20. Hanya untuk tes. */
  pagesPerChunk?: number;
  /** Snapshot statistik setelah tiap chunk. Dipakai SyncJob.progress. */
  onProgress?: (stats: RtsRunStats) => Promise<void> | void;
  /** Detak jantung tiap halaman, supaya job tidak dianggap basi di tengah chunk. */
  onHeartbeat?: () => Promise<void> | void;
}

export type { RtsRunStats };

export function openRtsWindow(opts: {
  backfill?: boolean;
  freshHours?: number;
  backfillCutoff?: Date;
  now?: number;
} = {}) {
  const now = opts.now ?? Date.now();
  const freshHours = opts.freshHours ?? DEFAULT_FRESH_HOURS;
  const backfill = !!opts.backfill;
  return {
    backfill,
    freshHours,
    freshCutoffMs: backfill ? 0 : now - freshHours * 3600 * 1000,
    backfillCutoff: opts.backfillCutoff ?? DEFAULT_BACKFILL_CUTOFF,
    endDate: new Date(now),
    rtsAgeCutoff: new Date(now - CREATE_MAX_RTS_AGE_DAYS * 86400 * 1000),
    t0: now,
  };
}

function snapshotStats(stats: RtsRunStats): RtsRunStats {
  return JSON.parse(JSON.stringify(stats)) as RtsRunStats;
}

export async function doSync(opts: SyncOpts = {}) {
  const apiKey = process.env.MENGANTAR_API_KEY;
  const baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) {
    throw new Error("Mengantar API key/base URL belum di-set di env");
  }

  const db = opts.db ?? prisma;
  const window = openRtsWindow(opts);
  const pass = createRtsPass({ ...window, dryRun: !!opts.dryRun });
  const lookups = await loadRtsLookups(db);
  const pagesPerChunk = Math.max(1, opts.pagesPerChunk ?? RTS_PAGES_PER_CHUNK);
  const deadlineAt = window.t0 + RTS_FETCH_DEADLINE_MS;

  let cursor: string | undefined;
  let stoppedBy: FetchStoppedBy = "empty";
  let strategy = "cursor";
  let fetchComplete = false;
  let closed = false;

  while (pass.pages < RTS_MAX_PAGES && Date.now() < deadlineAt) {
    const remainingPages = RTS_MAX_PAGES - pass.pages;
    const chunk = await fetchMengantarChunk<RtsOrder>({
      baseUrl,
      apiKey,
      category: "rts",
      ...(pass.backfill ? { startDate: pass.backfillCutoff, endDate: pass.endDate } : {}),
      size: MENGANTAR_MAX_PAGE_SIZE,
      deadlineMs: Math.max(1, deadlineAt - Date.now()),
      maxPages: remainingPages,
      pageLimit: Math.min(pagesPerChunk, remainingPages),
      cursor,
      seen: pass.seen,
      seenCursors: pass.seenCursors,
      requestOrdinal: pass.requestOrdinal,
      onPage: opts.onHeartbeat,
    });
    pass.requestOrdinal = chunk.requestOrdinal;
    pass.pages += chunk.stats.pages;
    pass.kept += chunk.orders.length;
    strategy = chunk.stats.strategy;
    pass.stats.pages = pass.pages;
    pass.stats.fetched = pass.kept;
    pass.stats.unique = pass.kept;
    pass.stats.stoppedBy = chunk.stats.stoppedBy;
    await absorbRtsPass(pass, db, chunk.orders, lookups);
    if (opts.onProgress) await opts.onProgress(snapshotStats(pass.stats));
    if (!chunk.nextCursor) {
      stoppedBy = chunk.stats.stoppedBy;
      fetchComplete = chunk.fetchComplete;
      closed = true;
      break;
    }
    cursor = chunk.nextCursor;
  }

  if (!closed) {
    fetchComplete = false;
    stoppedBy = Date.now() >= deadlineAt ? "deadline" : "maxpages";
  }

  sealRtsPass(pass, fetchComplete, stoppedBy);
  console.log(`[rts-sync] fetched ${pass.kept} unique orders in ${pass.pages} pages (${Date.now() - window.t0}ms, stoppedBy=${stoppedBy}, strategy=${strategy}, complete=${fetchComplete})`);
  const result = await finalizeRtsPass(pass, db);

  if (pass.dryRun) {
    console.log(`[rts-sync] DRY RUN (no writes) — complete=${fetchComplete} create=${pass.would.create} fullUpdate=${pass.would.fullUpdate} claimUpdate=${pass.would.claimUpdate} touch=${pass.would.touch} deleteCandidates=${pass.stats.deleteSkipped?.candidates ?? 0} (auto-delete off)`);
    return result;
  }

  if (opts.onProgress) await opts.onProgress(snapshotStats(pass.stats));
  console.log(`[rts-sync] done in ${Date.now() - window.t0}ms — mode=${pass.stats.mode} complete=${pass.stats.fetchComplete} fetched=${pass.stats.fetched} created=${pass.stats.created} fullUpdated=${pass.stats.fullUpdated} claimUpdated=${pass.stats.claimUpdated} touched=${pass.stats.touched} deleted=${pass.stats.deleted} deleteSkipped=${JSON.stringify(pass.stats.deleteSkipped)} skippedPodSummary=${JSON.stringify(pass.stats.skippedPodSummary)}`);
  return result;
}
