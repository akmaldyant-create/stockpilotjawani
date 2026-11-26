import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { runRtsChunk } from "@/lib/cloudflare/rts-chunk";
import type { WorkerEnv } from "@/lib/cloudflare/types";
import { runRtsWorkflow } from "@/lib/cloudflare/workflow-run";
import { STALE_AFTER_MS, type SyncJobKind, type SyncJobRecord, type SyncJobStore } from "@/lib/jobs/types";
import { rtsScratchPrefix } from "@/lib/rts-sync-pass";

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
    const row: SyncJobRecord = { ...input, id: input.id ?? `m${this.rows.length + 1}`, progress: { ...input.progress }, result: null };
    this.rows.push(row);
    return row;
  }

  async update(id: string, patch: Partial<Omit<SyncJobRecord, "id" | "kind">>): Promise<SyncJobRecord> {
    const row = this.rows.find((item) => item.id === id);
    if (!row) throw new Error(`job ${id} tidak ada`);
    Object.assign(row, patch);
    if (patch.progress) row.progress = { ...patch.progress };
    return row;
  }
}

function scratchDb(jobId: string, failDelete = false) {
  const rows = new Map<string, string>([[`${rtsScratchPrefix(jobId)}0`, "{\"draft\":[\"RESI-A\"]}"]]);
  const db = {
    $disconnect: async () => undefined,
    syncJob: { findUnique: async () => null },
    mengantarSyncState: {
      deleteMany: async (args: { where: { key: { startsWith: string } } }) => {
        const prefix = args.where.key.startsWith;
        for (const key of [...rows.keys()]) {
          if (key.startsWith(prefix)) rows.delete(key);
        }
        if (failDelete) throw new Error("hapus gagal https://user:secret@mengantar.example/v1");
        return { count: 0 };
      },
    },
  };
  return { db: db as unknown as PrismaClient, rows };
}

function workflowEnv(): WorkerEnv {
  const binding = { create: async () => undefined };
  return {
    HYPERDRIVE: { connectionString: "postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot" },
    RtsSyncWorkflow: binding,
    InputMengantarPullWorkflow: binding,
    ScalevSyncWorkflow: binding,
    MengantarPickupSyncWorkflow: binding,
  };
}

async function withLogs(run: () => Promise<void>): Promise<string> {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => {
    lines.push(args.map((item) => String(item)).join(" "));
  };
  try {
    await run();
  } finally {
    console.error = original;
  }
  return lines.join("\n");
}

test("workflow menghapus scratch saat chunk gagal, dan error bersih tetap yang dilempar", async () => {
  const jobId = "job-chunk";
  const { db, rows } = scratchDb(jobId);
  const logs = await withLogs(async () => {
    await assert.rejects(
      () => runRtsWorkflow({
        async do(_name, _config, callback) {
          return callback();
        },
      }, workflowEnv(), jobId, async () => {
        throw new Error("chunk gagal");
      }, () => db),
      /chunk gagal/,
    );
  });
  assert.equal(rows.size, 0);
  assert.equal(logs.includes("https://"), false);
});

test("workflow menghapus scratch saat final gagal, cleanup tidak mengganti error asli", async () => {
  const jobId = "job-final";
  const { db, rows } = scratchDb(jobId, true);
  const logs = await withLogs(async () => {
    await assert.rejects(
      () => runRtsWorkflow({
        async do(_name, _config, callback) {
          return callback();
        },
      }, workflowEnv(), jobId, async (args) => {
        if (args.finish) throw new Error("final gagal");
        return { cursor: "next", done: false };
      }, () => db),
      (error: unknown) => error instanceof Error && error.message === "final gagal",
    );
  });
  assert.equal(rows.size, 0);
  assert.match(logs, /\[url\]/);
  assert.equal(logs.includes("https://"), false);
  assert.equal(logs.includes("secret"), false);
});

test("chunk yang sudah tidak RUNNING menghapus scratch, termasuk job basi", async () => {
  const store = new MemorySyncJobStore();
  const staleAt = new Date(Date.now() - STALE_AFTER_MS - 1000);
  const stale = await store.insert({
    kind: "RTS_SYNC",
    status: "RUNNING",
    trigger: "CRON",
    triggeredById: null,
    progress: {},
    result: null,
    error: null,
    startedAt: staleAt,
    finishedAt: null,
    heartbeatAt: staleAt,
  });
  const finished = await store.insert({
    kind: "RTS_SYNC",
    status: "FAILED",
    trigger: "MANUAL",
    triggeredById: null,
    progress: {},
    result: null,
    error: "sudah gagal",
    startedAt: new Date(),
    finishedAt: new Date(),
    heartbeatAt: new Date(),
  });
  const staleDb = scratchDb(stale.id);
  const failedDb = scratchDb(finished.id);
  const staleOut = await runRtsChunk({ jobId: stale.id, cursor: "c1", store, db: staleDb.db });
  const failedOut = await runRtsChunk({ jobId: finished.id, cursor: null, store, db: failedDb.db });
  assert.equal(staleOut.done, true);
  assert.equal(failedOut.done, true);
  assert.equal(staleDb.rows.size, 0);
  assert.equal(failedDb.rows.size, 0);
  assert.equal(store.rows.find((row) => row.id === stale.id)?.status, "FAILED");
  assert.equal(store.rows.find((row) => row.id === stale.id)?.error, "stale");
});
