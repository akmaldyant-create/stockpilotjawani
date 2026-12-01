import assert from "node:assert/strict";
import test from "node:test";
import { enqueueRtsSync } from "./run-rts-job";
import { readJob, startJob, updateProgress } from "./sync-job";
import {
  STALE_AFTER_MS,
  sanitizeJobError,
  type SyncJobKind,
  type SyncJobRecord,
  type SyncJobStore,
} from "./types";

class MemorySyncJobStore implements SyncJobStore {
  readonly rows: SyncJobRecord[] = [];
  private tails = new Map<string, Promise<void>>();

  async transact<T>(kind: SyncJobKind, fn: (store: SyncJobStore) => Promise<T>): Promise<T> {
    const prev = this.tails.get(kind) ?? Promise.resolve();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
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
    return this.rows
      .filter((row) => row.kind === kind && row.status === "QUEUED")
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  }

  async findById(id: string): Promise<SyncJobRecord | null> {
    return this.rows.find((row) => row.id === id) ?? null;
  }

  async findLatest(kind: SyncJobKind): Promise<SyncJobRecord | null> {
    const rows = this.rows
      .filter((row) => row.kind === kind)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    return rows[0] ?? null;
  }

  async insert(input: Omit<SyncJobRecord, "id"> & { id?: string }): Promise<SyncJobRecord> {
    const row: SyncJobRecord = {
      ...input,
      id: input.id ?? `m${this.rows.length + 1}`,
      progress: { ...input.progress },
      result: input.result ? { ...input.result } : null,
    };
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

const NOW = new Date("2026-11-25T12:00:00.000Z");

test("dua startJob berurutan saat RUNNING masih segar menghasilkan satu job", async () => {
  const store = new MemorySyncJobStore();
  const first = await startJob({ kind: "RTS_SYNC", trigger: "MANUAL", triggeredById: "user-1" }, store, NOW);
  const second = await startJob({ kind: "RTS_SYNC", trigger: "CRON" }, store, new Date(NOW.getTime() + 1000));
  assert.equal(first.reused, false);
  assert.equal(second.reused, true);
  assert.equal(second.job.id, first.job.id);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0]?.status, "RUNNING");
});

test("dua startJob bersamaan terkunci jadi satu job", async () => {
  const store = new MemorySyncJobStore();
  const [first, second] = await Promise.all([
    startJob({ kind: "RTS_SYNC", trigger: "MANUAL" }, store, NOW),
    startJob({ kind: "RTS_SYNC", trigger: "MANUAL" }, store, NOW),
  ]);
  assert.equal(first.job.id, second.job.id);
  assert.equal(store.rows.length, 1);
  assert.equal(first.reused !== second.reused, true);
});

test("enqueue dua kali hanya menjadwalkan runner sekali", async () => {
  const store = new MemorySyncJobStore();
  let starts = 0;
  const runner = {
    start() {
      starts += 1;
    },
  };
  const first = await enqueueRtsSync({
    trigger: "MANUAL",
    triggeredById: "user-1",
    opts: {},
    store,
    runner,
  });
  const second = await enqueueRtsSync({
    trigger: "MANUAL",
    triggeredById: "user-1",
    opts: {},
    store,
    runner,
  });
  assert.equal(first.id, second.id);
  assert.equal(starts, 1);
  assert.equal(store.rows.length, 1);
});

test("job RUNNING dengan heartbeat lebih dari 10 menit menjadi FAILED stale saat dibaca", async () => {
  const store = new MemorySyncJobStore();
  const heartbeatAt = new Date(NOW.getTime() - STALE_AFTER_MS - 1);
  const created = await store.insert({
    kind: "RTS_SYNC",
    status: "RUNNING",
    trigger: "CRON",
    triggeredById: null,
    progress: { pages: 4 },
    result: null,
    error: null,
    startedAt: heartbeatAt,
    finishedAt: null,
    heartbeatAt,
  });
  const read = await readJob(created.id, store, NOW);
  assert.equal(read?.status, "FAILED");
  assert.equal(read?.error, "stale");
  assert.ok(read?.finishedAt);

  const fresh = await startJob({ kind: "RTS_SYNC", trigger: "MANUAL" }, store, NOW);
  assert.equal(fresh.reused, false);
  assert.notEqual(fresh.job.id, created.id);
  assert.equal(store.rows.filter((row) => row.status === "RUNNING").length, 1);
});

test("heartbeat tepat 10 menit masih mengunci, updateProgress menaikkan detak", async () => {
  const store = new MemorySyncJobStore();
  const heartbeatAt = new Date(NOW.getTime() - STALE_AFTER_MS);
  await store.insert({
    kind: "RTS_SYNC",
    status: "RUNNING",
    trigger: "MANUAL",
    triggeredById: null,
    progress: {},
    result: null,
    error: null,
    startedAt: heartbeatAt,
    finishedAt: null,
    heartbeatAt,
  });
  const reused = await startJob({ kind: "RTS_SYNC", trigger: "MANUAL" }, store, NOW);
  assert.equal(reused.reused, true);
  const later = new Date(NOW.getTime() + 5_000);
  const updated = await updateProgress(reused.job.id, { pages: 3, fetched: 12 }, store, later);
  assert.equal(updated?.progress.pages, 3);
  assert.equal(updated?.progress.fetched, 12);
  assert.equal(updated?.heartbeatAt.getTime(), later.getTime());
  assert.equal(updated?.status, "RUNNING");
});

test("sanitizeJobError membuang URL", () => {
  const message = sanitizeJobError(new Error("Mengantar API 500 https://mengantar.example/api/public/secret-token/order"));
  assert.equal(message.includes("http"), false);
  assert.equal(message.includes("secret-token"), false);
  assert.equal(message.includes("api/public"), false);
  assert.match(message, /Mengantar API 500 \[url\]/);

  const pgMessage = sanitizeJobError(
    new Error("Koneksi gagal ke postgresql://postgres:super-secret-pass@db.example:5432/postgres"),
  );
  assert.equal(pgMessage.includes("postgres"), false);
  assert.equal(pgMessage.includes("super-secret-pass"), false);
  assert.match(pgMessage, /Koneksi gagal ke \[url\]/);
});
