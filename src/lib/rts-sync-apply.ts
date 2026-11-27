import { Prisma, type PrismaClient } from "@prisma/client";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";
import {
  buildRtsDraft,
  summarizeSkippedPodCodes,
  isReturnAtWarehouse,
  type RtsDraft,
  type SkippedPodBucket,
} from "@/lib/rts-courier-rules";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";
import { shouldDeleteMissingReturns } from "@/lib/rts-sync-policy";

export interface RtsOrder {
  _id?: string;
  ORDER_ID?: string;
  cnote_no?: string;
  GOODS_DESC?: string;
  SHIPPER_NAME?: string;
  createdAt?: string;
  courier?: string;
  pod_code?: string;
  status?: string;
  lastStatusChange?: string;
  claimStatus?: unknown;
}

export interface RtsRunStats {
  fetched: number;
  fetchComplete: boolean;
  pages: number;
  unique: number;
  stoppedBy: string;
  mode: string;
  freshHours: number;
  created: number;
  fullUpdated: number;
  claimUpdated: number;
  touched: number;
  deleted: number;
  deleteSkipped: null | { reason: string; candidates: number };
  skippedNotArrived: number;
  skippedNoResi: number;
  skippedNoWarehouse: number;
  skippedNoMapping: number;
  skippedStaleRts: number;
  unmappedItems: string[];
  skippedPodSummary: { buckets: SkippedPodBucket[]; truncated: number };
}

export interface RtsWould {
  create: number;
  fullUpdate: number;
  claimUpdate: number;
  touch: number;
  createResis: string[];
  createResiScopes: { resi: string; warehouseId: string }[];
  delete: number;
  deleteResis: string[];
  deleteResiScopes: { resi: string; warehouseId: string }[];
}

type MappingLookup = Map<string, { id: string; qtyPerOrder: number }[]>;
type PodOrder = { courier?: string; pod_code?: string; status?: string };

export function emptyRtsStats(mode: string, freshHours: number): RtsRunStats {
  return {
    fetched: 0,
    fetchComplete: false,
    pages: 0,
    unique: 0,
    stoppedBy: "empty",
    mode,
    freshHours,
    created: 0,
    fullUpdated: 0,
    claimUpdated: 0,
    touched: 0,
    deleted: 0,
    deleteSkipped: null,
    skippedNotArrived: 0,
    skippedNoResi: 0,
    skippedNoWarehouse: 0,
    skippedNoMapping: 0,
    skippedStaleRts: 0,
    unmappedItems: [],
    skippedPodSummary: { buckets: [], truncated: 0 },
  };
}

export function emptyWould(): RtsWould {
  return {
    create: 0,
    fullUpdate: 0,
    claimUpdate: 0,
    touch: 0,
    createResis: [],
    createResiScopes: [],
    delete: 0,
    deleteResis: [],
    deleteResiScopes: [],
  };
}

export async function absorbRtsOrders(args: {
  orders: RtsOrder[];
  db: PrismaClient;
  stats: RtsRunStats;
  mappingLookup: MappingLookup;
  warehouseByName: Map<string, string>;
  unmappedNames: Set<string>;
  skippedPodOrders: PodOrder[];
  draftResis: Set<string>;
  isBackfill: boolean;
  freshCutoffMs: number;
  dryRun: boolean;
  rtsAgeCutoff: Date;
  would: RtsWould;
}): Promise<void> {
  const draftMap = new Map<string, RtsDraft>();
  const newUnmapped: string[] = [];

  for (const order of args.orders) {
    if (!isReturnAtWarehouse(order)) {
      args.stats.skippedNotArrived++;
      args.skippedPodOrders.push(order);
      continue;
    }

    const warehouseName = parseOriginToWarehouse(order.SHIPPER_NAME ?? "");
    const warehouseId = warehouseName ? args.warehouseByName.get(warehouseName) : null;
    if (!warehouseId) {
      args.stats.skippedNoWarehouse++;
      continue;
    }

    const built = buildRtsDraft(order, warehouseId, args.mappingLookup);
    if (!built) {
      args.stats.skippedNoResi++;
      continue;
    }
    if (built.draft.items.length === 0) args.stats.skippedNoMapping++;
    for (const name of built.unmappedNames) {
      if (!args.unmappedNames.has(name)) {
        args.unmappedNames.add(name);
        args.stats.unmappedItems.push(name);
        newUnmapped.push(name);
      }
    }
    draftMap.set(built.draft.resi, built.draft);
    args.draftResis.add(built.draft.resi);
  }

  if (newUnmapped.length > 0) {
    await bulkUpsertUnmappedItems(newUnmapped, "mengantar");
  }

  const apiResiList = Array.from(draftMap.keys());
  const [existingByResi, existingReturnLogs] = await Promise.all([
    apiResiList.length > 0
      ? args.db.pendingReturn.findMany({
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
      ? args.db.returnLog.findMany({
          where: { resi: { in: apiResiList } },
          select: { id: true, resi: true, createdAt: true },
        })
      : Promise.resolve([]),
  ]);

  const existingByResiMap = new Map(existingByResi.map((row) => [row.resi, row]));
  const returnLogByResi = new Map(existingReturnLogs.map((row) => [row.resi, row]));

  const toCreate: { draft: RtsDraft; markReceivedFrom?: { id: string; createdAt: Date } }[] = [];
  const toFullUpdate: { id: string; draft: RtsDraft; markReceivedFrom?: { id: string; createdAt: Date } }[] = [];
  const toClaimUpdate: { id: string; claimStatus: string | null }[] = [];
  const toTouchIds: string[] = [];
  let claimOnFull = 0;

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
      const rtsRecent = draft.arrivedAt != null && draft.arrivedAt.getTime() >= args.rtsAgeCutoff.getTime();
      if (!rtsRecent && !markReceivedFrom) {
        args.stats.skippedStaleRts++;
        continue;
      }
      toCreate.push({ draft, markReceivedFrom });
    } else {
      const isFresh = draft.arrivedAt != null && draft.arrivedAt.getTime() >= args.freshCutoffMs;
      const itemsIncomplete = existing._count.items === 0 && draft.items.length > 0;
      const arrivedAtChanged = draft.arrivedAt != null && existing.arrivedAt?.getTime() !== draft.arrivedAt.getTime();
      if (isFresh || markReceivedFrom || itemsIncomplete || arrivedAtChanged) {
        toFullUpdate.push({ id: existing.id, draft, markReceivedFrom });
        if (claimStatusChanged) {
          claimOnFull += 1;
          args.stats.claimUpdated++;
        }
      } else if (claimStatusChanged) {
        toClaimUpdate.push({ id: existing.id, claimStatus: draft.claimStatus });
      } else {
        toTouchIds.push(existing.id);
      }
    }
  }

  args.would.create += toCreate.length;
  args.would.fullUpdate += toFullUpdate.length;
  args.would.claimUpdate += claimOnFull + toClaimUpdate.length;
  args.would.touch += toTouchIds.length;
  for (const entry of toCreate) {
    args.would.createResis.push(entry.draft.resi);
    args.would.createResiScopes.push({ resi: entry.draft.resi, warehouseId: entry.draft.warehouseId });
  }

  if (args.dryRun) return;

  if (toCreate.length > 0) {
    const CHUNK = 10;
    for (let i = 0; i < toCreate.length; i += CHUNK) {
      const chunk = toCreate.slice(i, i + CHUNK);
      const inserted = await Promise.all(
        chunk.map(async ({ draft, markReceivedFrom }) => {
          try {
            await args.db.pendingReturn.create({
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
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return 0;
            throw error;
          }
        }),
      );
      args.stats.created += inserted.reduce<number>((sum, count) => sum + count, 0);
    }
  }

  if (toFullUpdate.length > 0) {
    await args.db.pendingReturnItem.deleteMany({
      where: { pendingReturnId: { in: toFullUpdate.map((row) => row.id) } },
    });
    const CHUNK = 10;
    for (let i = 0; i < toFullUpdate.length; i += CHUNK) {
      const chunk = toFullUpdate.slice(i, i + CHUNK);
      await Promise.all(
        chunk.map(({ id, draft, markReceivedFrom }) =>
          args.db.pendingReturn.update({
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
          }),
        ),
      );
    }
    args.stats.fullUpdated += toFullUpdate.length;
  }

  if (toClaimUpdate.length > 0) {
    const CHUNK = 25;
    for (let i = 0; i < toClaimUpdate.length; i += CHUNK) {
      const chunk = toClaimUpdate.slice(i, i + CHUNK);
      await Promise.all(
        chunk.map(({ id, claimStatus }) =>
          args.db.pendingReturn.update({
            where: { id },
            data: { claimStatus, syncedAt: new Date() },
          }),
        ),
      );
    }
    args.stats.claimUpdated += toClaimUpdate.length;
  }

  if (toTouchIds.length > 0) {
    await args.db.pendingReturn.updateMany({
      where: { id: { in: toTouchIds } },
      data: { syncedAt: new Date() },
    });
    args.stats.touched += toTouchIds.length;
  }
}

export async function finalizeRtsDeletes(args: {
  db: PrismaClient;
  stats: RtsRunStats;
  draftResis: Set<string>;
  fetchComplete: boolean;
  isBackfill: boolean;
  rtsAgeCutoff: Date;
  dryRun: boolean;
  would: RtsWould;
}): Promise<void> {
  const existingInRange = await args.db.pendingReturn.findMany({
    where: {
      channel: "mengantar",
      receivedAt: null,
      arrivedAt: { gte: args.rtsAgeCutoff },
    },
    select: { id: true, resi: true, warehouseId: true },
  });
  const toDelete = existingInRange.filter((row) => !args.draftResis.has(row.resi));
  const deleteAllowed = shouldDeleteMissingReturns(args.fetchComplete, args.isBackfill);
  if (toDelete.length > 0 && !deleteAllowed) {
    args.stats.deleteSkipped = { reason: "auto-delete-disabled", candidates: toDelete.length };
  }
  args.would.delete = deleteAllowed ? toDelete.length : 0;
  args.would.deleteResis = deleteAllowed ? toDelete.map((row) => row.resi).slice(0, 100) : [];
  args.would.deleteResiScopes = deleteAllowed
    ? toDelete.slice(0, 100).map((row) => ({ resi: row.resi, warehouseId: row.warehouseId }))
    : [];
  if (args.dryRun) return;
  if (deleteAllowed && toDelete.length > 0) {
    await args.db.pendingReturn.deleteMany({
      where: { id: { in: toDelete.map((row) => row.id) } },
    });
    args.stats.deleted = toDelete.length;
  }
}

export function publishSkippedSummary(stats: RtsRunStats, skippedPodOrders: PodOrder[]): void {
  stats.skippedPodSummary = summarizeSkippedPodCodes(skippedPodOrders);
}
