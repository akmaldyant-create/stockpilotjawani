import type { PrismaClient } from "@prisma/client";
import { indexScalevMappings, addSkippedPodOrder, summarizePodCounts, type SkippedPodBucket } from "@/lib/rts-courier-rules";
import { INTERNAL_JOB_PROGRESS_KEY } from "@/lib/jobs/internal-progress";
import {
  absorbRtsOrders,
  emptyRtsStats,
  emptyWould,
  finalizeRtsDeletes,
  type RtsOrder,
  type RtsRunStats,
  type RtsWould,
} from "@/lib/rts-sync-apply";
/** Kelanjutan di `progress._cf` harus tetap di bawah anggaran ini. Daftar resi tidak masuk. */
export const RTS_CONTINUATION_JSON_BUDGET = 8_000;

const SCRATCH_PREFIX = "rts-scratch:";

type PodOrder = { courier?: string; pod_code?: string; status?: string };

export interface RtsLookups {
  mappingLookup: ReturnType<typeof indexScalevMappings>;
  warehouseByName: Map<string, string>;
}

interface WouldCounters {
  create: number;
  fullUpdate: number;
  claimUpdate: number;
  touch: number;
}

export interface RtsScratchPart {
  seen: string[];
  cursors: string[];
  draft: string[];
  createResis: string[];
  createScopes: { resi: string; warehouseId: string }[];
}

/** State lintas chunk yang boleh disimpan di progress. Tanpa daftar resi. */
export interface RtsContinuation {
  v: 2;
  requestOrdinal: number;
  pages: number;
  kept: number;
  backfill: boolean;
  dryRun: boolean;
  freshHours: number;
  freshCutoffMs: number;
  backfillCutoff: string;
  endDate: string;
  rtsAgeCutoff: string;
  t0: number;
  scratchParts: number;
  podCounts: SkippedPodBucket[];
  stats: RtsRunStats;
  would: WouldCounters;
}

export interface RtsPass {
  requestOrdinal: number;
  pages: number;
  kept: number;
  seen: Set<string>;
  seenCursors: Set<string>;
  draftResis: Set<string>;
  unmappedNames: Set<string>;
  skippedPodOrders: PodOrder[];
  podCounts: Map<string, SkippedPodBucket>;
  stats: RtsRunStats;
  would: RtsWould;
  backfill: boolean;
  dryRun: boolean;
  freshHours: number;
  freshCutoffMs: number;
  backfillCutoff: Date;
  endDate: Date;
  rtsAgeCutoff: Date;
  t0: number;
  scratchParts: number;
}

interface ScratchCursor {
  seen: Set<string>;
  cursors: Set<string>;
  draft: Set<string>;
  createLen: number;
  scopeLen: number;
}

export function rtsScratchPrefix(jobId: string): string {
  return `${SCRATCH_PREFIX}${jobId}:`;
}

export function createRtsPass(input: {
  backfill: boolean;
  dryRun: boolean;
  freshHours: number;
  freshCutoffMs: number;
  backfillCutoff: Date;
  endDate: Date;
  rtsAgeCutoff: Date;
  t0: number;
}): RtsPass {
  return {
    requestOrdinal: 0,
    pages: 0,
    kept: 0,
    seen: new Set(),
    seenCursors: new Set(),
    draftResis: new Set(),
    unmappedNames: new Set(),
    skippedPodOrders: [],
    podCounts: new Map(),
    stats: emptyRtsStats(input.backfill ? "backfill" : "incremental", input.freshHours),
    would: emptyWould(),
    backfill: input.backfill,
    dryRun: input.dryRun,
    freshHours: input.freshHours,
    freshCutoffMs: input.freshCutoffMs,
    backfillCutoff: input.backfillCutoff,
    endDate: input.endDate,
    rtsAgeCutoff: input.rtsAgeCutoff,
    t0: input.t0,
    scratchParts: 0,
  };
}

export async function loadRtsLookups(db: PrismaClient): Promise<RtsLookups> {
  const [savedMappings, warehouses] = await Promise.all([
    db.scalevMapping.findMany({ include: { product: { select: { id: true, sku: true } } } }),
    db.warehouse.findMany({ where: { isActive: true } }),
  ]);
  return {
    mappingLookup: indexScalevMappings(savedMappings),
    warehouseByName: new Map(warehouses.map((row) => [row.name, row.id])),
  };
}

export async function absorbRtsPass(
  pass: RtsPass,
  db: PrismaClient,
  orders: RtsOrder[],
  lookups: RtsLookups,
): Promise<void> {
  if (orders.length > 0) {
    await absorbRtsOrders({
      orders,
      db,
      stats: pass.stats,
      mappingLookup: lookups.mappingLookup,
      warehouseByName: lookups.warehouseByName,
      unmappedNames: pass.unmappedNames,
      skippedPodOrders: pass.skippedPodOrders,
      draftResis: pass.draftResis,
      isBackfill: pass.backfill,
      freshCutoffMs: pass.freshCutoffMs,
      dryRun: pass.dryRun,
      rtsAgeCutoff: pass.rtsAgeCutoff,
      would: pass.would,
    });
    for (const order of pass.skippedPodOrders) addSkippedPodOrder(pass.podCounts, order);
    pass.skippedPodOrders.length = 0;
  }
  pass.stats.skippedPodSummary = summarizePodCounts(pass.podCounts.values());
}

export function sealRtsPass(pass: RtsPass, fetchComplete: boolean, stoppedBy: string): void {
  pass.stats.pages = pass.pages;
  pass.stats.fetched = pass.kept;
  pass.stats.unique = pass.kept;
  pass.stats.fetchComplete = fetchComplete;
  pass.stats.stoppedBy = stoppedBy;
  pass.stats.skippedPodSummary = summarizePodCounts(pass.podCounts.values());
}

export async function finalizeRtsPass(pass: RtsPass, db: PrismaClient) {
  await finalizeRtsDeletes({
    db,
    stats: pass.stats,
    draftResis: pass.draftResis,
    fetchComplete: pass.stats.fetchComplete,
    isBackfill: pass.backfill,
    rtsAgeCutoff: pass.rtsAgeCutoff,
    dryRun: pass.dryRun,
    would: pass.would,
  });
  if (pass.dryRun) {
    return {
      ...pass.stats,
      dryRun: true as const,
      wouldCreate: pass.would.create,
      wouldFullUpdate: pass.would.fullUpdate,
      wouldClaimUpdate: pass.would.claimUpdate,
      wouldTouch: pass.would.touch,
      wouldDelete: pass.would.delete,
      wouldDeleteResis: pass.would.deleteResis,
      wouldDeleteResiScopes: pass.would.deleteResiScopes,
      toCreateResis: pass.would.createResis,
      toCreateResiScopes: pass.would.createResiScopes,
    };
  }
  await db.mengantarSyncState.upsert({
    where: { key: "returns_sync_last_run" },
    create: { key: "returns_sync_last_run", value: JSON.stringify(pass.stats) },
    update: { value: JSON.stringify(pass.stats) },
  }).catch((error) => console.error("[rts-sync] gagal tulis marker:", error instanceof Error ? error.message : "unknown"));
  return pass.stats;
}

export function readContinuation(progress: Record<string, unknown>): RtsContinuation | null {
  const raw = progress[INTERNAL_JOB_PROGRESS_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as RtsContinuation;
  if (row.v !== 2 || !row.stats || !Array.isArray(row.podCounts)) return null;
  return row;
}

export function continuationFromPass(pass: RtsPass): RtsContinuation {
  return {
    v: 2,
    requestOrdinal: pass.requestOrdinal,
    pages: pass.pages,
    kept: pass.kept,
    backfill: pass.backfill,
    dryRun: pass.dryRun,
    freshHours: pass.freshHours,
    freshCutoffMs: pass.freshCutoffMs,
    backfillCutoff: pass.backfillCutoff.toISOString(),
    endDate: pass.endDate.toISOString(),
    rtsAgeCutoff: pass.rtsAgeCutoff.toISOString(),
    t0: pass.t0,
    scratchParts: pass.scratchParts,
    podCounts: [...pass.podCounts.values()].map((bucket) => ({ ...bucket })),
    stats: JSON.parse(JSON.stringify(pass.stats)) as RtsRunStats,
    would: {
      create: pass.would.create,
      fullUpdate: pass.would.fullUpdate,
      claimUpdate: pass.would.claimUpdate,
      touch: pass.would.touch,
    },
  };
}

export function applyScratchParts(pass: RtsPass, parts: RtsScratchPart[]): void {
  for (const part of parts) {
    for (const id of part.seen) pass.seen.add(id);
    for (const cursor of part.cursors) pass.seenCursors.add(cursor);
    for (const resi of part.draft) pass.draftResis.add(resi);
    pass.would.createResis.push(...part.createResis);
    pass.would.createResiScopes.push(...part.createScopes);
  }
}

export function passFromContinuation(cont: RtsContinuation, parts: RtsScratchPart[]): RtsPass {
  const stats = JSON.parse(JSON.stringify(cont.stats)) as RtsRunStats;
  const would = emptyWould();
  would.create = cont.would.create;
  would.fullUpdate = cont.would.fullUpdate;
  would.claimUpdate = cont.would.claimUpdate;
  would.touch = cont.would.touch;
  const podCounts = new Map<string, SkippedPodBucket>();
  for (const bucket of cont.podCounts) {
    podCounts.set(`${bucket.courier}\0${bucket.podCode}\0${bucket.status}`, { ...bucket });
  }
  const pass: RtsPass = {
    requestOrdinal: cont.requestOrdinal,
    pages: cont.pages,
    kept: cont.kept,
    seen: new Set(),
    seenCursors: new Set(),
    draftResis: new Set(),
    unmappedNames: new Set(stats.unmappedItems),
    skippedPodOrders: [],
    podCounts,
    stats,
    would,
    backfill: cont.backfill,
    dryRun: cont.dryRun,
    freshHours: cont.freshHours,
    freshCutoffMs: cont.freshCutoffMs,
    backfillCutoff: new Date(cont.backfillCutoff),
    endDate: new Date(cont.endDate),
    rtsAgeCutoff: new Date(cont.rtsAgeCutoff),
    t0: cont.t0,
    scratchParts: cont.scratchParts,
  };
  applyScratchParts(pass, parts);
  return pass;
}

export function noteScratchTail(pass: RtsPass, nextIndex: number): void {
  if (nextIndex > pass.scratchParts) pass.scratchParts = nextIndex;
}

export function captureScratchCursor(pass: RtsPass): ScratchCursor {
  return {
    seen: new Set(pass.seen),
    cursors: new Set(pass.seenCursors),
    draft: new Set(pass.draftResis),
    createLen: pass.would.createResis.length,
    scopeLen: pass.would.createResiScopes.length,
  };
}

export function scratchDelta(before: ScratchCursor, pass: RtsPass): RtsScratchPart | null {
  const part: RtsScratchPart = {
    seen: [...pass.seen].filter((id) => !before.seen.has(id)),
    cursors: [...pass.seenCursors].filter((cursor) => !before.cursors.has(cursor)),
    draft: [...pass.draftResis].filter((resi) => !before.draft.has(resi)),
    createResis: pass.would.createResis.slice(before.createLen),
    createScopes: pass.would.createResiScopes.slice(before.scopeLen),
  };
  const empty = part.seen.length + part.cursors.length + part.draft.length + part.createResis.length + part.createScopes.length === 0;
  if (empty) return null;
  return part;
}

function partNumber(key: string, prefix: string): number {
  const value = Number(key.slice(prefix.length));
  return Number.isFinite(value) ? value : 0;
}

export async function loadRtsScratch(db: PrismaClient, jobId: string): Promise<{ parts: RtsScratchPart[]; nextIndex: number }> {
  const prefix = rtsScratchPrefix(jobId);
  const rows = await db.mengantarSyncState.findMany({ where: { key: { startsWith: prefix } } });
  const indexed = rows
    .map((row) => ({ index: partNumber(row.key, prefix), part: JSON.parse(row.value) as RtsScratchPart }))
    .sort((a, b) => a.index - b.index);
  const nextIndex = indexed.reduce((max, row) => Math.max(max, row.index + 1), 0);
  return { parts: indexed.map((row) => row.part), nextIndex };
}

export async function saveRtsScratch(db: PrismaClient, jobId: string, part: number, delta: RtsScratchPart): Promise<void> {
  const key = `${rtsScratchPrefix(jobId)}${part}`;
  const value = JSON.stringify(delta);
  await db.mengantarSyncState.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

export async function deleteRtsScratch(db: PrismaClient, jobId: string): Promise<void> {
  await db.mengantarSyncState.deleteMany({ where: { key: { startsWith: rtsScratchPrefix(jobId) } } });
}

