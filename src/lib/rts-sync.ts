import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";
import { fetchAllMengantarPages, MENGANTAR_MAX_PAGE_SIZE } from "@/lib/mengantar-fetch";
import { shouldDeleteMissingReturns } from "@/lib/rts-sync-policy";
import {
  buildRtsDraft,
  indexScalevMappings,
  isReturnAtWarehouse,
  summarizeSkippedPodCodes,
  type RtsDraft,
} from "@/lib/rts-courier-rules";

export { RTS_RANGE_DAYS, shouldDeleteMissingReturns } from "@/lib/rts-sync-policy";

// Sync harian: category=rts tanpa dateRange (cursor, size 100). Backfill mengirim
// startDate = backfillCutoff sampai sekarang, tanpa dipotong 30 hari. Deadline fetch
// 270s, di bawah maxDuration route 300s. fetchComplete hanya kalau cursor habis.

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

interface MengantarOrder {
  _id: string;
  ORDER_ID: string;
  cnote_no: string;
  GOODS_DESC: string;
  SHIPPER_NAME: string;
  createdAt: string;
  courier?: string;
  pod_code?: string;
  status?: string;
  lastStatusChange?: string;
  claimStatus?: unknown;
}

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

  const t0 = Date.now();
  const { orders: allOrders, fetchComplete, stats: fetchStats } = await fetchAllMengantarPages<MengantarOrder>({
    baseUrl,
    apiKey,
    category: "rts",
    ...(isBackfill ? { startDate: backfillCutoff, endDate: now } : {}),
    size: MENGANTAR_MAX_PAGE_SIZE,
    deadlineMs: 270_000,
    maxPages: 2000,
  });
  console.log(`[rts-sync] fetched ${allOrders.length} unique orders in ${fetchStats.pages} pages (${fetchStats.elapsedMs}ms, stoppedBy=${fetchStats.stoppedBy}, strategy=${fetchStats.strategy}, complete=${fetchComplete})`);

  const [savedMappings, warehouses] = await Promise.all([
    db.scalevMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    }),
    db.warehouse.findMany({ where: { isActive: true } }),
  ]);

  const mappingLookup = indexScalevMappings(savedMappings);
  const warehouseByName = new Map(warehouses.map((w) => [w.name, w.id]));

  const draftMap = new Map<string, RtsDraft>();
  const stats = {
    fetched: allOrders.length,
    fetchComplete,
    pages: fetchStats.pages,
    unique: fetchStats.unique,
    stoppedBy: fetchStats.stoppedBy,
    mode: isBackfill ? "backfill" : "incremental",
    freshHours,
    created: 0,
    fullUpdated: 0,
    claimUpdated: 0,
    touched: 0,
    deleted: 0,
    deleteSkipped: null as null | { reason: string; candidates: number },
    skippedNotArrived: 0,
    skippedNoResi: 0,
    skippedNoWarehouse: 0,
    skippedNoMapping: 0,
    skippedStaleRts: 0,
    unmappedItems: [] as string[],
    skippedPodSummary: { buckets: [] as { courier: string; podCode: string; status: string; count: number }[], truncated: 0 },
  };
  const unmappedNames = new Set<string>();
  const skippedPodOrders: { courier?: string; pod_code?: string; status?: string }[] = [];

  for (const order of allOrders) {
    if (!isReturnAtWarehouse(order)) {
      stats.skippedNotArrived++;
      skippedPodOrders.push(order);
      continue;
    }

    const warehouseName = parseOriginToWarehouse(order.SHIPPER_NAME ?? "");
    const warehouseId = warehouseName ? warehouseByName.get(warehouseName) : null;
    if (!warehouseId) { stats.skippedNoWarehouse++; continue; }

    const built = buildRtsDraft(order, warehouseId, mappingLookup);
    if (!built) { stats.skippedNoResi++; continue; }
    if (built.draft.items.length === 0) stats.skippedNoMapping++;
    for (const name of built.unmappedNames) {
      if (!unmappedNames.has(name)) {
        unmappedNames.add(name);
        stats.unmappedItems.push(name);
      }
    }
    draftMap.set(built.draft.resi, built.draft);
  }

  stats.skippedPodSummary = summarizeSkippedPodCodes(skippedPodOrders);

  await bulkUpsertUnmappedItems(unmappedNames, "mengantar");

  // existingInRange: kandidat yang WOULD dihapus dulu (belum di-scan, RTS-nya masih
  // dalam CREATE_MAX_RTS_AGE_DAYS berdasarkan arrivedAt). Auto-delete tetap mati.
  const rtsAgeCutoff = new Date(Date.now() - CREATE_MAX_RTS_AGE_DAYS * 86400 * 1000);
  const apiResiList = Array.from(draftMap.keys());
  const [existingInRange, existingByResi, existingReturnLogs] = await Promise.all([
    db.pendingReturn.findMany({
      where: {
        channel: "mengantar",
        receivedAt: null,
        arrivedAt: { gte: rtsAgeCutoff },
      },
      select: { id: true, resi: true },
    }),
    apiResiList.length > 0
      ? db.pendingReturn.findMany({
          where: { resi: { in: apiResiList } },
          select: {
            id: true,
            resi: true,
            receivedAt: true,
            arrivedAt: true,
            claimStatus: true,
            _count: { select: { items: true } },
          },
        })
      : Promise.resolve([]),
    apiResiList.length > 0
      ? db.returnLog.findMany({
          where: { resi: { in: apiResiList } },
          select: { id: true, resi: true, createdAt: true },
        })
      : Promise.resolve([]),
  ]);

  const existingByResiMap = new Map(existingByResi.map((p) => [p.resi, p]));
  const returnLogByResi = new Map(existingReturnLogs.map((l) => [l.resi, l]));

  type CreateEntry = { draft: RtsDraft; markReceivedFrom?: { id: string; createdAt: Date } };
  type UpdateEntry = { id: string; draft: RtsDraft; markReceivedFrom?: { id: string; createdAt: Date } };
  type ClaimUpdateEntry = { id: string; claimStatus: string | null };
  const toCreate: CreateEntry[] = [];
  const toFullUpdate: UpdateEntry[] = [];
  const toClaimUpdate: ClaimUpdateEntry[] = [];
  const toTouchIds: string[] = [];
  for (const draft of draftMap.values()) {
    const existing = existingByResiMap.get(draft.resi);
    const claimStatusChanged = existing != null && existing.claimStatus !== draft.claimStatus;
    if (existing?.receivedAt) {
      if (claimStatusChanged) toClaimUpdate.push({ id: existing.id, claimStatus: draft.claimStatus });
      continue;
    }
    const log = returnLogByResi.get(draft.resi);
    const markReceivedFrom = log ? { id: log.id, createdAt: log.createdAt } : undefined;
    if (!existing) {
      const rtsRecent = draft.arrivedAt != null && draft.arrivedAt.getTime() >= rtsAgeCutoff.getTime();
      if (!rtsRecent && !markReceivedFrom) { stats.skippedStaleRts++; continue; }
      toCreate.push({ draft, markReceivedFrom });
    } else {
      const isFresh = draft.arrivedAt != null && draft.arrivedAt.getTime() >= freshCutoffMs;
      const itemsIncomplete = existing._count.items === 0 && draft.items.length > 0;
      const arrivedAtChanged = draft.arrivedAt != null && existing.arrivedAt?.getTime() !== draft.arrivedAt.getTime();
      if (isFresh || markReceivedFrom || itemsIncomplete || arrivedAtChanged) {
        toFullUpdate.push({ id: existing.id, draft, markReceivedFrom });
        if (claimStatusChanged) stats.claimUpdated++;
      } else if (claimStatusChanged) {
        toClaimUpdate.push({ id: existing.id, claimStatus: draft.claimStatus });
      } else {
        toTouchIds.push(existing.id);
      }
    }
  }

  const apiResiSet = new Set(apiResiList);
  const toDelete = existingInRange.filter((p) => !apiResiSet.has(p.resi));
  const deleteAllowed = shouldDeleteMissingReturns(fetchComplete, isBackfill);
  if (toDelete.length > 0 && !deleteAllowed) {
    stats.deleteSkipped = { reason: "auto-delete-disabled", candidates: toDelete.length };
  }

  if (opts.dryRun) {
    console.log(`[rts-sync] DRY RUN (no writes) — complete=${fetchComplete} create=${toCreate.length} fullUpdate=${toFullUpdate.length} claimUpdate=${stats.claimUpdated + toClaimUpdate.length} touch=${toTouchIds.length} deleteCandidates=${toDelete.length} (auto-delete off)`);
    return {
      ...stats,
      dryRun: true,
      wouldCreate: toCreate.length,
      wouldFullUpdate: toFullUpdate.length,
      wouldClaimUpdate: stats.claimUpdated + toClaimUpdate.length,
      wouldTouch: toTouchIds.length,
      wouldDelete: deleteAllowed ? toDelete.length : 0,
      wouldDeleteResis: deleteAllowed ? toDelete.map((p) => p.resi).slice(0, 100) : [],
      toCreateResis: toCreate.map((c) => c.draft.resi),
    };
  }

  if (toCreate.length > 0) {
    const CHUNK = 10;
    for (let i = 0; i < toCreate.length; i += CHUNK) {
      const chunk = toCreate.slice(i, i + CHUNK);
      const inserted = await Promise.all(
        chunk.map(async ({ draft, markReceivedFrom }) => {
          try {
            await db.pendingReturn.create({
              data: {
                resi: draft.resi,
                channel: "mengantar",
                warehouseId: draft.warehouseId,
                rawItemName: draft.rawItemName || null,
                claimStatus: draft.claimStatus,
                arrivedAt: draft.arrivedAt,
                ...(markReceivedFrom
                  ? { receivedAt: markReceivedFrom.createdAt, receivedReturnLogId: markReceivedFrom.id }
                  : {}),
                items: { create: draft.items },
              },
            });
            return 1;
          } catch (error) {
            // Scan live bisa membuat resi yang sama di antara find dan create.
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return 0;
            throw error;
          }
        })
      );
      stats.created += inserted.reduce<number>((sum, count) => sum + count, 0);
    }
  }

  if (toFullUpdate.length > 0) {
    await db.pendingReturnItem.deleteMany({
      where: { pendingReturnId: { in: toFullUpdate.map((u) => u.id) } },
    });
    const CHUNK = 10;
    for (let i = 0; i < toFullUpdate.length; i += CHUNK) {
      const chunk = toFullUpdate.slice(i, i + CHUNK);
      await Promise.all(
        chunk.map(({ id, draft, markReceivedFrom }) =>
          db.pendingReturn.update({
            where: { id },
            data: {
              channel: "mengantar",
              warehouseId: draft.warehouseId,
              rawItemName: draft.rawItemName || null,
              claimStatus: draft.claimStatus,
              syncedAt: new Date(),
              arrivedAt: draft.arrivedAt,
              ...(markReceivedFrom
                ? { receivedAt: markReceivedFrom.createdAt, receivedReturnLogId: markReceivedFrom.id }
                : {}),
              items: { create: draft.items },
            },
          })
        )
      );
    }
    stats.fullUpdated = toFullUpdate.length;
  }

  if (toClaimUpdate.length > 0) {
    const CHUNK = 25;
    for (let i = 0; i < toClaimUpdate.length; i += CHUNK) {
      const chunk = toClaimUpdate.slice(i, i + CHUNK);
      await Promise.all(
        chunk.map(({ id, claimStatus }) =>
          db.pendingReturn.update({
            where: { id },
            data: { claimStatus, syncedAt: new Date() },
          })
        )
      );
    }
    stats.claimUpdated += toClaimUpdate.length;
  }

  if (toTouchIds.length > 0) {
    await db.pendingReturn.updateMany({
      where: { id: { in: toTouchIds } },
      data: { syncedAt: new Date() },
    });
    stats.touched = toTouchIds.length;
  }

  // Auto-delete massal dimatikan. shouldDeleteMissingReturns selalu false, jadi
  // PendingReturn belum di-scan (contoh 3067662600783097) tidak ikut terhapus
  // kalau resinya hilang dari halaman category=rts.
  if (deleteAllowed && toDelete.length > 0) {
    await db.pendingReturn.deleteMany({
      where: { id: { in: toDelete.map((p) => p.id) } },
    });
    stats.deleted = toDelete.length;
  }

  await db.mengantarSyncState.upsert({
    where: { key: "returns_sync_last_run" },
    create: { key: "returns_sync_last_run", value: JSON.stringify(stats) },
    update: { value: JSON.stringify(stats) },
  }).catch((e) => console.error("[rts-sync] gagal tulis marker:", e));

  console.log(`[rts-sync] done in ${Date.now() - t0}ms — mode=${stats.mode} complete=${stats.fetchComplete} fetched=${stats.fetched} created=${stats.created} fullUpdated=${stats.fullUpdated} claimUpdated=${stats.claimUpdated} touched=${stats.touched} deleted=${stats.deleted} deleteSkipped=${JSON.stringify(stats.deleteSkipped)} skippedPodSummary=${JSON.stringify(stats.skippedPodSummary)}`);
  return stats;
}
