import type { PrismaClient } from "@prisma/client";
import { queryDirectPg } from "@/lib/cloudflare/direct-pg";
import { nameVariants, suggestKodeposCandidates, type KodeposCandidate } from "@/lib/kodepos";
import { dbContext } from "@/lib/prisma";
import { canonicalMengantarOrigin } from "@/lib/stock-mutation";

export const ALL_BUCKETS = [
  "ready",
  "needs_review",
  "bad_kodepos",
  "stok_kurang",
  "sent",
  "send_uncertain",
  "failed",
  "excluded",
] as const;
export const ACTIVE_BUCKETS = ["ready", "needs_review", "bad_kodepos", "stok_kurang"] as const;
export const HISTORY_BUCKETS = ["sent", "send_uncertain", "failed", "excluded"] as const;

export type BucketName = (typeof ALL_BUCKETS)[number];
export type ActiveBucketName = (typeof ACTIVE_BUCKETS)[number];
export type HistoryBucketName = (typeof HISTORY_BUCKETS)[number];

export const DEFAULT_HISTORY_LIMIT = 100;
export const MAX_HISTORY_LIMIT = 200;

export const INPUT_MENGANTAR_ORDER_SELECT = {
  id: true,
  scalevOrderId: true,
  orderId: true,
  bucket: true,
  runId: true,
  receiverName: true,
  receiverPhone: true,
  province: true,
  city: true,
  kecamatan: true,
  postalCode: true,
  notes: true,
  courier: true,
  courierService: true,
  origin: true,
  weight: true,
  quantity: true,
  goodsDesc: true,
  codAmount: true,
  suggestedKodepos: true,
  validationNote: true,
  suggestedWarehouse: true,
  needsReviewReason: true,
  resi: true,
  sentAt: true,
  sendError: true,
  receiverScoreRate: true,
  receiverScoreTotal: true,
  receiverScoreRts: true,
  receiverScoreUndelivered: true,
  receiverScoreCheckedAt: true,
  paymentMethod: true,
  scalevHandlerId: true,
  scalevHandlerName: true,
  scalevHandlerEmail: true,
  mengantarAssigneeId: true,
  confirmedAt: true,
  pulledAt: true,
} as const;

const ORDER_COLUMNS_SQL = Object.keys(INPUT_MENGANTAR_ORDER_SELECT)
  .map((col) => `"${col}"`)
  .join(", ");

type KodeposRefDirectRow = {
  cityKey: string;
  kecKey: string;
  kodepos: string;
  kecamatan: string;
  kelurahan: string;
  city: string;
};

export interface InputMengantarOrderRow {
  scalevOrderId: string;
  bucket: string;
  runId: string | null;
  origin: string | null;
  city: string | null;
  kecamatan: string | null;
  pulledAt: Date;
  [key: string]: unknown;
}

export interface InputMengantarListDb {
  inputMengantarRun: {
    findFirst(args: object): Promise<{ id: string } | null>;
  };
  inputMengantarOrder: {
    findMany(args: object): Promise<InputMengantarOrderRow[]>;
    count(args: object): Promise<number>;
    groupBy(args: object): Promise<Array<{ bucket: string; _count: { _all: number } }>>;
  };
  kodeposRef?: PrismaClient["kodeposRef"];
}

export interface InputMengantarListParams {
  scope?: string | null;
  bucket?: string | null;
  page?: number;
  limit?: number;
  search?: string | null;
}

export interface HistoryPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface InputMengantarListResult {
  buckets: Record<BucketName, unknown[]>;
  counts: Record<BucketName, number>;
  lastPulledAt: Date | null;
  activeRunId: string | null;
  pagination?: HistoryPagination;
}

function emptyBuckets(): Record<BucketName, unknown[]> {
  return {
    ready: [],
    needs_review: [],
    bad_kodepos: [],
    stok_kurang: [],
    sent: [],
    send_uncertain: [],
    failed: [],
    excluded: [],
  };
}

function emptyCounts(): Record<BucketName, number> {
  return {
    ready: 0,
    needs_review: 0,
    bad_kodepos: 0,
    stok_kurang: 0,
    sent: 0,
    send_uncertain: 0,
    failed: 0,
    excluded: 0,
  };
}

function toOrderDto(
  row: InputMengantarOrderRow,
  candidates: KodeposCandidate[] = [],
) {
  return {
    ...row,
    origin: canonicalMengantarOrigin(row.origin),
    kodeposCandidates: candidates,
  };
}

function isActiveBucket(bucket: string): bucket is ActiveBucketName {
  return (ACTIVE_BUCKETS as readonly string[]).includes(bucket);
}

function isHistoryBucket(bucket: string): bucket is HistoryBucketName {
  return (HISTORY_BUCKETS as readonly string[]).includes(bucket);
}

function buildHistorySearchWhere(bucket: HistoryBucketName, search: string) {
  const bucketFilter =
    bucket === "send_uncertain" ? { bucket: { in: ["send_uncertain", "sending"] } } : { bucket };
  if (!search) return bucketFilter;
  return {
    ...bucketFilter,
    OR: [
      { orderId: { contains: search, mode: "insensitive" } },
      { receiverName: { contains: search, mode: "insensitive" } },
      { kecamatan: { contains: search, mode: "insensitive" } },
      { city: { contains: search, mode: "insensitive" } },
      { postalCode: { contains: search, mode: "insensitive" } },
      { goodsDesc: { contains: search, mode: "insensitive" } },
      { resi: { contains: search, mode: "insensitive" } },
      { validationNote: { contains: search, mode: "insensitive" } },
      { notes: { contains: search, mode: "insensitive" } },
      { sendError: { contains: search, mode: "insensitive" } },
      { scalevHandlerName: { contains: search, mode: "insensitive" } },
      { scalevHandlerEmail: { contains: search, mode: "insensitive" } },
    ],
  };
}

async function attachBadKodeposCandidates(
  db: InputMengantarListDb,
  badKodeposRows: InputMengantarOrderRow[],
  allowDirectPg = false,
): Promise<Map<string, KodeposCandidate[]>> {
  if (badKodeposRows.length === 0) return new Map();
  let directRows: KodeposRefDirectRow[] | undefined;
  if (allowDirectPg) {
    const kecKeys = [...new Set(badKodeposRows.flatMap((row) => nameVariants(row.kecamatan, false)))];
    if (kecKeys.length === 0) return new Map(badKodeposRows.map((row) => [row.scalevOrderId, []]));
    const loaded = await queryDirectPg<KodeposRefDirectRow>(
      `SELECT "cityKey", "kecKey", "kodepos", "kecamatan", "kelurahan", "city" FROM "KodeposRef" WHERE "kecKey" = ANY($1::text[])`,
      [kecKeys],
      { skip: Boolean(dbContext.getStore()) },
    );
    if (loaded !== null) directRows = loaded;
  }
  if (!directRows && !db.kodeposRef) return new Map();
  const candidatesList = await suggestKodeposCandidates(
    db as unknown as PrismaClient,
    badKodeposRows.map((row) => ({ city: row.city, kecamatan: row.kecamatan })),
    directRows,
  );
  return new Map(badKodeposRows.map((row, idx) => [row.scalevOrderId, candidatesList[idx] ?? []]));
}

async function loadActiveScope(db: InputMengantarListDb, allowDirectPg = false) {
  let activeRun: { id: string } | null = null;
  let uncertainCount = 0;
  let rows: InputMengantarOrderRow[] | null = null;

  if (allowDirectPg) {
    const skip = Boolean(dbContext.getStore());
    const [directRuns, directUncertain] = await Promise.all([
      queryDirectPg<{ id: string }>(
        `SELECT "id" FROM "InputMengantarRun" WHERE "status" = 'ACTIVE' ORDER BY "startedAt" DESC LIMIT 1`,
        [],
        { skip },
      ),
      queryDirectPg<{ cnt: number | bigint }>(
        `SELECT COUNT(*)::int AS "cnt" FROM "InputMengantarOrder" WHERE "bucket" IN ('send_uncertain', 'sending')`,
        [],
        { skip },
      ),
    ]);
    if (directRuns !== null && directUncertain !== null) {
      activeRun = directRuns[0] ?? null;
      uncertainCount = Number(directUncertain[0]?.cnt ?? 0);
      if (activeRun) {
        rows = await queryDirectPg<InputMengantarOrderRow>(
          `SELECT ${ORDER_COLUMNS_SQL} FROM "InputMengantarOrder" WHERE "runId" = $1 AND "bucket" = ANY($2::text[]) ORDER BY "pulledAt" DESC`,
          [activeRun.id, [...ACTIVE_BUCKETS]],
          { skip },
        );
      } else {
        rows = [];
      }
    }
  }

  if (rows === null) {
    const [runRow, cnt] = await Promise.all([
      db.inputMengantarRun.findFirst({
        where: { status: "ACTIVE" },
        orderBy: { startedAt: "desc" },
        select: { id: true },
      }),
      db.inputMengantarOrder.count({
        where: { bucket: { in: ["send_uncertain", "sending"] } },
      }),
    ]);
    activeRun = runRow;
    uncertainCount = cnt;
  }

  const buckets = emptyBuckets();
  const counts = emptyCounts();
  counts.send_uncertain = uncertainCount;
  if (!activeRun) {
    return { buckets, counts, lastPulledAt: null, activeRunId: null };
  }

  const resolvedRows = rows ?? await db.inputMengantarOrder.findMany({
    where: { runId: activeRun.id, bucket: { in: [...ACTIVE_BUCKETS] } },
    orderBy: { pulledAt: "desc" },
    select: INPUT_MENGANTAR_ORDER_SELECT,
  });

  const grouped: Record<ActiveBucketName, InputMengantarOrderRow[]> = {
    ready: [],
    needs_review: [],
    bad_kodepos: [],
    stok_kurang: [],
  };
  for (const row of resolvedRows) {
    const target: ActiveBucketName = isActiveBucket(row.bucket) ? row.bucket : "stok_kurang";
    grouped[target].push(row);
    counts[target] += 1;
  }

  const candidatesByOrderId = await attachBadKodeposCandidates(db, grouped.bad_kodepos, allowDirectPg);
  for (const b of ACTIVE_BUCKETS) {
    buckets[b] = grouped[b].map((row) =>
      toOrderDto(row, b === "bad_kodepos" ? (candidatesByOrderId.get(row.scalevOrderId) ?? []) : []),
    );
  }

  return {
    buckets,
    counts,
    lastPulledAt: resolvedRows[0]?.pulledAt ?? null,
    activeRunId: activeRun.id,
  };
}

async function loadHistoryScope(db: InputMengantarListDb, params: InputMengantarListParams) {
  const targetBucket: HistoryBucketName =
    params.bucket && isHistoryBucket(params.bucket) ? params.bucket : "sent";
  const page = Math.max(1, Math.trunc(params.page ?? 1) || 1);
  const limit = Math.min(
    MAX_HISTORY_LIMIT,
    Math.max(1, Math.trunc(params.limit ?? DEFAULT_HISTORY_LIMIT) || DEFAULT_HISTORY_LIMIT),
  );
  const search = (params.search ?? "").trim().slice(0, 120);
  const where = buildHistorySearchWhere(targetBucket, search);

  const [groupedCounts, totalFiltered, rows] = await Promise.all([
    db.inputMengantarOrder.groupBy({
      by: ["bucket"],
      where: { bucket: { in: [...HISTORY_BUCKETS, "sending"] } },
      _count: { _all: true },
    }),
    db.inputMengantarOrder.count({ where }),
    db.inputMengantarOrder.findMany({
      where,
      orderBy: { pulledAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: INPUT_MENGANTAR_ORDER_SELECT,
    }),
  ]);

  const buckets = emptyBuckets();
  const counts = emptyCounts();
  for (const entry of groupedCounts) {
    if (entry.bucket === "sending") {
      counts.send_uncertain += entry._count._all;
    } else if (isHistoryBucket(entry.bucket)) {
      counts[entry.bucket] += entry._count._all;
    }
  }
  buckets[targetBucket] = rows.map((row) => toOrderDto(row));

  const pagination: HistoryPagination = {
    page,
    limit,
    total: totalFiltered,
    totalPages: Math.max(1, Math.ceil(totalFiltered / limit)),
  };

  return {
    buckets,
    counts,
    lastPulledAt: null,
    activeRunId: null,
    pagination,
  };
}

async function loadBoundedCombined(db: InputMengantarListDb) {
  const [activeResult, historyRows, historyCounts] = await Promise.all([
    loadActiveScope(db),
    db.inputMengantarOrder.findMany({
      where: { bucket: { in: [...HISTORY_BUCKETS, "sending"] } },
      orderBy: { pulledAt: "desc" },
      take: MAX_HISTORY_LIMIT,
      select: INPUT_MENGANTAR_ORDER_SELECT,
    }),
    db.inputMengantarOrder.groupBy({
      by: ["bucket"],
      where: { bucket: { in: [...HISTORY_BUCKETS, "sending"] } },
      _count: { _all: true },
    }),
  ]);

  activeResult.counts.send_uncertain = 0;
  for (const entry of historyCounts) {
    if (entry.bucket === "sending") {
      activeResult.counts.send_uncertain += entry._count._all;
    } else if (isHistoryBucket(entry.bucket)) {
      activeResult.counts[entry.bucket] += entry._count._all;
    }
  }
  for (const row of historyRows) {
    const b: HistoryBucketName =
      row.bucket === "sending" ? "send_uncertain" : isHistoryBucket(row.bucket) ? row.bucket : "failed";
    activeResult.buckets[b].push(toOrderDto(row));
  }
  return activeResult;
}

export async function loadInputMengantarList(
  db: InputMengantarListDb,
  params: InputMengantarListParams = {},
  options: { allowDirectPg?: boolean } = {},
): Promise<InputMengantarListResult> {
  if (params.scope === "active") return loadActiveScope(db, options.allowDirectPg);
  if (params.scope === "history") return loadHistoryScope(db, params);
  return loadBoundedCombined(db);
}
