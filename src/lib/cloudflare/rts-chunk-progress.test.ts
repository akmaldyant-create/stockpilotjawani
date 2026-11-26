import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { runRtsChunk } from "@/lib/cloudflare/rts-chunk";
import { INTERNAL_JOB_PROGRESS_KEY } from "@/lib/jobs/internal-progress";
import { startJob } from "@/lib/jobs/sync-job";
import type { SyncJobKind, SyncJobRecord, SyncJobStore } from "@/lib/jobs/types";
import { continuationFromPass, createRtsPass, RTS_CONTINUATION_JSON_BUDGET, saveRtsScratch } from "@/lib/rts-sync-pass";
import { doSync, openRtsWindow } from "@/lib/rts-sync";

class MemorySyncJobStore implements SyncJobStore {
  readonly rows: SyncJobRecord[] = [];
  private tails = new Map<string, Promise<void>>();

  async transact<T>(kind: SyncJobKind, fn: (store: SyncJobStore) => Promise<T>): Promise<T> {
    const prev = this.tails.get(kind) ?? Promise.resolve();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    this.tails.set(kind, prev.then(() => gate));
    await prev;
    try {
      return await fn(this);
    } finally {
      release();
    }
  }

  async findRunning(kind: SyncJobKind): Promise<SyncJobRecord[]> {
    return this.rows.filter((row) => row.kind === kind && row.status === "RUNNING");
  }

  async findQueued(kind: SyncJobKind): Promise<SyncJobRecord[]> {
    return this.rows.filter((row) => row.kind === kind && row.status === "QUEUED");
  }

  async findById(id: string): Promise<SyncJobRecord | null> {
    return this.rows.find((row) => row.id === id) ?? null;
  }

  async findLatest(kind: SyncJobKind): Promise<SyncJobRecord | null> {
    return this.rows.filter((row) => row.kind === kind).at(-1) ?? null;
  }

  async insert(input: Omit<SyncJobRecord, "id"> & { id?: string }): Promise<SyncJobRecord> {
    const row: SyncJobRecord = { ...input, id: input.id ?? `m${this.rows.length + 1}`, progress: { ...input.progress }, result: null };
    this.rows.push(row);
    return row;
  }

  async update(id: string, patch: Partial<Omit<SyncJobRecord, "id" | "kind">>): Promise<SyncJobRecord> {
    const row = this.rows.find((item) => item.id === id);
    if (!row) throw new Error(`job ${id} tidak ada`);
    Object.assign(row, patch);
    if (patch.progress) row.progress = { ...patch.progress };
    if (patch.result) row.result = { ...patch.result };
    return row;
  }
}

function order(overrides: Record<string, unknown>) {
  return {
    GOODS_DESC: "TENNA (1 Pcs)",
    SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
    courier: "JNE",
    pod_code: "R10",
    status: "RTS",
    lastStatusChange: new Date().toISOString(),
    ...overrides,
  };
}

const SMALL_PAGES = [
  {
    data: [
      order({ _id: "a", cnote_no: "RESIA" }),
      order({ _id: "a", cnote_no: "RESIA" }),
      order({ _id: "spx", cnote_no: "SPXNO", courier: "spx", pod_code: "4001", status: "DELIVERED" }),
    ],
    nextCursor: "c1",
  },
  {
    data: [
      order({ _id: "a", cnote_no: "RESIA" }),
      order({ _id: "b", cnote_no: "RESIB" }),
      order({ _id: "stale", cnote_no: "RESID", lastStatusChange: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString() }),
    ],
    nextCursor: "c2",
  },
  {
    data: [order({ _id: "c", cnote_no: "RESIC" })],
    nextCursor: "",
  },
];

const SMALL_EXISTING = [
  {
    id: "pr-c",
    resi: "RESIC",
    receivedAt: null,
    arrivedAt: new Date("2026-11-01T00:00:00.000Z"),
    claimStatus: null,
    _count: { items: 1 },
  },
  { id: "pr-orphan", resi: "3067662600783097" },
];

function business(stats: object) {
  const row = stats as Record<string, unknown>;
  return {
    fetched: row.fetched,
    fetchComplete: row.fetchComplete,
    pages: row.pages,
    unique: row.unique,
    stoppedBy: row.stoppedBy,
    created: row.created,
    fullUpdated: row.fullUpdated,
    claimUpdated: row.claimUpdated,
    touched: row.touched,
    deleted: row.deleted,
    deleteSkipped: row.deleteSkipped,
    skippedNotArrived: row.skippedNotArrived,
    skippedNoResi: row.skippedNoResi,
    skippedNoWarehouse: row.skippedNoWarehouse,
    skippedNoMapping: row.skippedNoMapping,
    skippedStaleRts: row.skippedStaleRts,
    unmappedItems: row.unmappedItems,
    skippedPodSummary: row.skippedPodSummary,
  };
}

function makeDb(existing: unknown[]) {
  const state = new Map<string, string>();
  const created: string[] = [];
  const db = {
    scalevMapping: { findMany: async () => [{ itemName: "TENNA", qtyPerOrder: 1, product: { id: "p1", sku: "TNA" } }] },
    warehouse: { findMany: async () => [{ id: "wh-kediri", name: "Kediri" }] },
    pendingReturn: {
      findMany: async () => existing,
      create: async (args: { data: { resi?: string } }) => {
        created.push(String(args.data.resi));
        return { id: "created" };
      },
      update: async () => ({ id: "updated" }),
      updateMany: async () => ({ count: 0 }),
      deleteMany: async () => ({ count: 0 }),
    },
    pendingReturnItem: { deleteMany: async () => ({ count: 0 }) },
    returnLog: { findMany: async () => [] },
    mengantarSyncState: {
      upsert: async (args: { where: { key: string }; create: { value: string }; update: { value: string } }) => {
        const value = state.has(args.where.key) ? args.update.value : args.create.value;
        state.set(args.where.key, value);
        return { key: args.where.key, value };
      },
      findMany: async (args: { where?: { key?: { startsWith?: string } } }) => {
        const prefix = args.where?.key?.startsWith ?? "";
        return [...state.entries()]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, value]) => ({ key, value }));
      },
      deleteMany: async (args: { where?: { key?: { startsWith?: string } } }) => {
        const prefix = args.where?.key?.startsWith ?? "";
        let count = 0;
        for (const key of [...state.keys()]) {
          if (key.startsWith(prefix)) {
            state.delete(key);
            count += 1;
          }
        }
        return { count };
      },
    },
  } as unknown as PrismaClient;
  return { db, created, state };
}

function pageAt(pages: { data: unknown[]; nextCursor: string }[], cursor: string | null) {
  if (!cursor) return pages[0];
  const index = Number(cursor.slice(1));
  return Number.isInteger(index) ? pages[index] : undefined;
}

async function withPages(pages: { data: unknown[]; nextCursor: string }[], run: () => Promise<void>): Promise<void> {
  const previousKey = process.env.MENGANTAR_API_KEY;
  const previousBase = process.env.MENGANTAR_BASE_URL;
  const original = globalThis.fetch;
  process.env.MENGANTAR_API_KEY = "test-key";
  process.env.MENGANTAR_BASE_URL = "https://mengantar.example";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const page = pageAt(pages, url.searchParams.get("cursor"));
    if (!page) throw new Error(`cursor tidak dikenal: ${url.searchParams.get("cursor")}`);
    return new Response(JSON.stringify({ success: true, ...page }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
    if (previousKey === undefined) delete process.env.MENGANTAR_API_KEY;
    else process.env.MENGANTAR_API_KEY = previousKey;
    if (previousBase === undefined) delete process.env.MENGANTAR_BASE_URL;
    else process.env.MENGANTAR_BASE_URL = previousBase;
  }
}

async function runChunked(args: {
  db: PrismaClient;
  backfill?: boolean;
  pagesPerChunk: number;
}): Promise<Record<string, unknown>> {
  const store = new MemorySyncJobStore();
  const { job } = await startJob({
    kind: "RTS_SYNC",
    trigger: "MANUAL",
    progress: { backfill: !!args.backfill },
  }, store);
  let cursor: string | null = null;
  let done = false;
  let guard = 0;
  while (!done) {
    const output = await runRtsChunk({
      jobId: job.id,
      cursor,
      store,
      db: args.db,
      pagesPerChunk: args.pagesPerChunk,
    });
    guard += 1;
    if (guard > 5000) throw new Error("chunk RTS tidak selesai");
    if (!output.done) {
      const saved = await store.findById(job.id);
      const cf = saved?.progress._cf as Record<string, unknown> | undefined;
      assert.ok(cf);
      assert.equal(cf.seen, undefined);
      assert.equal(cf.draftResis, undefined);
      assert.equal(cf.seenCursors, undefined);
      assert.equal(cf.skippedPodOrders, undefined);
      assert.ok(JSON.stringify(cf).length <= RTS_CONTINUATION_JSON_BUDGET);
      assert.ok(JSON.stringify(saved?.progress).length <= RTS_CONTINUATION_JSON_BUDGET * 2);
    }
    cursor = output.cursor;
    done = output.done;
  }
  const finished = await store.findById(job.id);
  assert.equal(finished?.status, "SUCCEEDED");
  return finished?.result ?? {};
}

test("jalur chunk dan doSync menghasilkan delete serta statistik yang sama", async () => {
  await withPages(SMALL_PAGES, async () => {
    const directDb = makeDb(SMALL_EXISTING);
    const chunkDb = makeDb(SMALL_EXISTING);
    const direct = await doSync({ db: directDb.db, pagesPerChunk: 1 });
    const chunked = await runChunked({ db: chunkDb.db, pagesPerChunk: 1 });
    assert.deepEqual(business(chunked), business(direct));
    assert.deepEqual(chunkDb.created, directDb.created);
    assert.equal(direct.deleted, 0);
    assert.equal(direct.deleteSkipped?.candidates, 1);
    assert.equal([...chunkDb.state.keys()].some((key) => key.startsWith("rts-scratch:")), false);

    const dryDirectDb = makeDb(SMALL_EXISTING);
    const dryChunkDb = makeDb(SMALL_EXISTING);
    const dryDirect = await doSync({ db: dryDirectDb.db, pagesPerChunk: 1, dryRun: true });
    const store = new MemorySyncJobStore();
    const { job } = await startJob({
      kind: "RTS_SYNC",
      trigger: "MANUAL",
      progress: { dryRun: true },
    }, store);
    let cursor: string | null = null;
    let done = false;
    while (!done) {
      const output = await runRtsChunk({ jobId: job.id, cursor, store, db: dryChunkDb.db, pagesPerChunk: 1 });
      cursor = output.cursor;
      done = output.done;
    }
    const drySaved = await store.findById(job.id);
    const dryRow = dryDirect as { dryRun?: boolean; wouldDelete?: number; deleteSkipped?: unknown; toCreateResis?: string[] };
    assert.equal(dryRow.dryRun, true);
    assert.equal(drySaved?.result?.dryRun, true);
    assert.equal(drySaved?.result?.wouldDelete, dryRow.wouldDelete);
    assert.deepEqual(drySaved?.result?.deleteSkipped, dryRow.deleteSkipped);
    assert.deepEqual(
      [...((drySaved?.result?.toCreateResis as string[]) ?? [])].sort(),
      [...(dryRow.toCreateResis ?? [])].sort(),
    );
    assert.equal(dryChunkDb.created.length, 0);
    assert.equal([...dryChunkDb.state.keys()].includes("returns_sync_last_run"), false);
    assert.equal([...dryChunkDb.state.keys()].some((key) => key.startsWith("rts-scratch:")), false);
  });
});

test("backfill banyak halaman menjaga progres kecil dan delete sama", async () => {
  const pageCount = 30;
  const perPage = 40;
  const pages = Array.from({ length: pageCount }, (_, page) => ({
    data: Array.from({ length: perPage }, (__, item) => order({
      _id: `id-${page}-${item}`,
      cnote_no: `R${page}-${item}`,
    })),
    nextCursor: page === pageCount - 1 ? "" : `c${page + 1}`,
  }));
  const existing = [
    {
      id: "keep",
      resi: "R0-0",
      receivedAt: null,
      arrivedAt: new Date(),
      claimStatus: null,
      _count: { items: 1 },
    },
    {
      id: "orphan",
      resi: "ORPHAN-NOT-IN-FEED",
      receivedAt: null,
      arrivedAt: new Date(),
      claimStatus: null,
      _count: { items: 0 },
    },
  ];
  await withPages(pages, async () => {
    const directDb = makeDb(existing);
    const chunkDb = makeDb(existing);
    const direct = await doSync({ db: directDb.db, pagesPerChunk: 1, backfill: true });
    const chunked = await runChunked({ db: chunkDb.db, pagesPerChunk: 1, backfill: true });
    assert.equal(direct.pages, pageCount);
    assert.equal(chunked.pages, pageCount);
    assert.equal(direct.fetchComplete, true);
    assert.deepEqual(business(chunked), business(direct));
    assert.equal(direct.deleted, 0);
    assert.equal(direct.deleteSkipped?.candidates, 1);
    assert.equal(chunked.deleteSkipped && (chunked.deleteSkipped as { candidates: number }).candidates, 1);
    assert.equal(direct.created, pageCount * perPage - 1);
    assert.equal([...chunkDb.state.keys()].some((key) => key.startsWith("rts-scratch:")), false);
  });
});

test("scratch yang sudah tertulis tidak ditimpa saat chunk diulang", async () => {
  const pages = [
    { data: [order({ _id: "id-b", cnote_no: "RESI-B" })], nextCursor: "c1" },
    { data: [order({ _id: "id-c", cnote_no: "RESI-C" })], nextCursor: "" },
  ];
  const existing = [
    {
      id: "keep-a",
      resi: "RESI-A",
      receivedAt: null,
      arrivedAt: new Date(),
      claimStatus: null,
      _count: { items: 1 },
    },
    {
      id: "orphan",
      resi: "ORPHAN-NOT-IN-FEED",
      receivedAt: null,
      arrivedAt: new Date(),
      claimStatus: null,
      _count: { items: 0 },
    },
  ];
  await withPages(pages, async () => {
    const { db, state } = makeDb(existing);
    const store = new MemorySyncJobStore();
    const pass = createRtsPass({ ...openRtsWindow({ backfill: true }), dryRun: false });
    const { job } = await startJob({
      kind: "RTS_SYNC",
      trigger: "MANUAL",
      progress: {
        backfill: true,
        [INTERNAL_JOB_PROGRESS_KEY]: continuationFromPass(pass),
      },
    }, store);
    await saveRtsScratch(db, job.id, 0, {
      seen: ["id-a"],
      cursors: [],
      draft: ["RESI-A"],
      createResis: [],
      createScopes: [],
    });
    const first = await runRtsChunk({ jobId: job.id, cursor: null, store, db, pagesPerChunk: 1 });
    assert.equal(first.done, false);
    const preserved = [...state.values()].some((value) => value.includes("RESI-A") && value.includes("id-a"));
    assert.equal(preserved, true);
    const second = await runRtsChunk({ jobId: job.id, cursor: first.cursor, store, db, pagesPerChunk: 1 });
    assert.equal(second.done, true);
    const saved = await store.findById(job.id);
    const skipped = saved?.result?.deleteSkipped as { candidates?: number } | null;
    assert.equal(skipped?.candidates, 1);
  });
});
