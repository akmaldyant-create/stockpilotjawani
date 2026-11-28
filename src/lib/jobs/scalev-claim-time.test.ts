import assert from "node:assert/strict";
import test from "node:test";
import { beginScalevJob } from "@/lib/jobs/scalev-queue";
import type { SyncJobKind, SyncJobRecord, SyncJobStore } from "@/lib/jobs/types";

class MemorySyncJobStore implements SyncJobStore {
  readonly rows: SyncJobRecord[] = [];

  async transact<T>(_kind: SyncJobKind, fn: (store: SyncJobStore) => Promise<T>): Promise<T> {
    return fn(this);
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
    return row;
  }
}

test("cron tanggal sama tidak membuat job kedua selagi yang pertama masih RUNNING", async () => {
  const store = new MemorySyncJobStore();
  const first = await beginScalevJob(
    { wibDate: "2026-11-18", trigger: "CRON" },
    store,
    new Date("2026-11-26T08:03:50.000Z"),
  );
  const second = await beginScalevJob(
    { wibDate: "2026-11-18", trigger: "CRON" },
    store,
    new Date("2026-11-26T08:03:56.515Z"),
  );
  assert.equal(second.start, false);
  assert.equal(second.job.id, first.job.id);
  assert.equal(store.rows.length, 1);
});

test("startedAt diambil sebelum lock, jadi bisa lebih awal dari finishedAt job sebelumnya", async () => {
  const store = new MemorySyncJobStore();
  const first = await beginScalevJob(
    { wibDate: "2026-11-18", trigger: "CRON" },
    store,
    new Date("2026-11-26T08:03:50.000Z"),
  );
  const finishedAt = new Date("2026-11-26T08:03:58.288Z");
  await store.update(first.job.id, { status: "SUCCEEDED", finishedAt });

  let releaseLock: () => void = () => {};
  const lock = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  let insideLock = 0;
  const waiting: SyncJobStore = {
    transact: async (kind, fn) => {
      await lock;
      insideLock = Date.now();
      return store.transact(kind, fn);
    },
    findRunning: (kind) => store.findRunning(kind),
    findQueued: (kind) => store.findQueued(kind),
    findById: (id) => store.findById(id),
    findLatest: (kind) => store.findLatest(kind),
    insert: (input) => store.insert(input),
    update: (id, patch) => store.update(id, patch),
  };

  const sampledBeforeLock = new Date("2026-11-26T08:03:56.515Z");
  const pending = beginScalevJob(
    { wibDate: "2026-11-18", trigger: "CRON" },
    waiting,
    sampledBeforeLock,
  );
  releaseLock();
  const second = await pending;

  assert.equal(second.start, true);
  assert.notEqual(second.job.id, first.job.id);
  assert.equal(second.job.startedAt.toISOString(), sampledBeforeLock.toISOString());
  assert.ok(second.job.startedAt.getTime() < finishedAt.getTime());
  assert.ok(insideLock >= second.job.startedAt.getTime());
  const running = await store.findRunning("SCALEV_SYNC");
  assert.deepEqual(running.map((row) => row.id), [second.job.id]);
});
