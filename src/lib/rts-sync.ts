import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fetchMengantarChunk } from "@/lib/mengantar-fetch-chunk";
import { MENGANTAR_MAX_PAGE_SIZE, type FetchStoppedBy, type MengantarFetchStrategy } from "@/lib/mengantar-fetch";
import { indexScalevMappings } from "@/lib/rts-courier-rules";
import {
  absorbRtsOrders,
  emptyRtsStats,
  emptyWould,
  finalizeRtsDeletes,
  publishSkippedSummary,
  type RtsOrder,
  type RtsRunStats,
} from "@/lib/rts-sync-apply";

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
  const isBackfill = !!opts.backfill;
  const freshHours = opts.freshHours ?? DEFAULT_FRESH_HOURS;
  const freshCutoffMs = isBackfill ? 0 : Date.now() - freshHours * 3600 * 1000;
  const backfillCutoff = opts.backfillCutoff ?? DEFAULT_BACKFILL_CUTOFF;
  const now = new Date();
  const pagesPerChunk = Math.max(1, opts.pagesPerChunk ?? RTS_PAGES_PER_CHUNK);
  const t0 = Date.now();
  const deadlineAt = t0 + RTS_FETCH_DEADLINE_MS;
  const rtsAgeCutoff = new Date(t0 - CREATE_MAX_RTS_AGE_DAYS * 86400 * 1000);
  const stats = emptyRtsStats(isBackfill ? "backfill" : "incremental", freshHours);
  const would = emptyWould();
  const seen = new Set<string>();
  const seenCursors = new Set<string>();
  const unmappedNames = new Set<string>();
  const skippedPodOrders: { courier?: string; pod_code?: string; status?: string }[] = [];
  const draftResis = new Set<string>();

  const [savedMappings, warehouses] = await Promise.all([
    db.scalevMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    }),
    db.warehouse.findMany({ where: { isActive: true } }),
  ]);
  const mappingLookup = indexScalevMappings(savedMappings);
  const warehouseByName = new Map(warehouses.map((row) => [row.name, row.id]));

  let cursor: string | undefined;
  let requestOrdinal = 0;
  let pages = 0;
  let kept = 0;
  let stoppedBy: FetchStoppedBy = "empty";
  let strategy: MengantarFetchStrategy = "cursor";
  let fetchComplete = false;
  let closed = false;

  while (pages < RTS_MAX_PAGES && Date.now() < deadlineAt) {
    const remainingPages = RTS_MAX_PAGES - pages;
    const chunk = await fetchMengantarChunk<RtsOrder>({
      baseUrl,
      apiKey,
      category: "rts",
      ...(isBackfill ? { startDate: backfillCutoff, endDate: now } : {}),
      size: MENGANTAR_MAX_PAGE_SIZE,
      deadlineMs: Math.max(1, deadlineAt - Date.now()),
      maxPages: remainingPages,
      pageLimit: Math.min(pagesPerChunk, remainingPages),
      cursor,
      seen,
      seenCursors,
      requestOrdinal,
      onPage: opts.onHeartbeat,
    });
    requestOrdinal = chunk.requestOrdinal;
    pages += chunk.stats.pages;
    kept += chunk.orders.length;
    strategy = chunk.stats.strategy;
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
        freshCutoffMs,
        dryRun: !!opts.dryRun,
        rtsAgeCutoff,
        would,
      });
    }
    publishSkippedSummary(stats, skippedPodOrders);
    if (opts.onProgress) await opts.onProgress(snapshotStats(stats));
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

  stats.pages = pages;
  stats.fetched = kept;
  stats.unique = kept;
  stats.fetchComplete = fetchComplete;
  stats.stoppedBy = stoppedBy;
  publishSkippedSummary(stats, skippedPodOrders);
  await finalizeRtsDeletes({
    db,
    stats,
    draftResis,
    fetchComplete,
    isBackfill,
    rtsAgeCutoff,
    dryRun: !!opts.dryRun,
    would,
  });

  console.log(`[rts-sync] fetched ${kept} unique orders in ${pages} pages (${Date.now() - t0}ms, stoppedBy=${stoppedBy}, strategy=${strategy}, complete=${fetchComplete})`);

  if (opts.dryRun) {
    console.log(`[rts-sync] DRY RUN (no writes) — complete=${fetchComplete} create=${would.create} fullUpdate=${would.fullUpdate} claimUpdate=${would.claimUpdate} touch=${would.touch} deleteCandidates=${stats.deleteSkipped?.candidates ?? 0} (auto-delete off)`);
    return {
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
    };
  }

  await db.mengantarSyncState.upsert({
    where: { key: "returns_sync_last_run" },
    create: { key: "returns_sync_last_run", value: JSON.stringify(stats) },
    update: { value: JSON.stringify(stats) },
  }).catch((error) => console.error("[rts-sync] gagal tulis marker:", error instanceof Error ? error.message : "unknown"));

  if (opts.onProgress) await opts.onProgress(snapshotStats(stats));

  console.log(`[rts-sync] done in ${Date.now() - t0}ms — mode=${stats.mode} complete=${stats.fetchComplete} fetched=${stats.fetched} created=${stats.created} fullUpdated=${stats.fullUpdated} claimUpdated=${stats.claimUpdated} touched=${stats.touched} deleted=${stats.deleted} deleteSkipped=${JSON.stringify(stats.deleteSkipped)} skippedPodSummary=${JSON.stringify(stats.skippedPodSummary)}`);
  return stats;
}
