import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { handleWorkerFetch } from "@/lib/cloudflare/fetch-handler";
import { beginWorkerRequest, finishWorkerRequest } from "@/lib/cloudflare/pg-pools";
import { createCloudflareJobRunner, isCloudflareWorker } from "@/lib/cloudflare/job-runner";
import { handleWorkerScheduled } from "@/lib/cloudflare/scheduled";
import { startCloudflareWorkflow } from "@/lib/cloudflare/start-workflow";
import { CRON_TO_KIND, CRON_TO_PATH, WORKFLOW_BINDING } from "@/lib/cloudflare/types";
import type { WorkerEnv } from "@/lib/cloudflare/types";
import { toRtsStepOutput } from "@/lib/cloudflare/rts-chunk";
import { runInputMengantarWorkflow, runRtsWorkflow, stepConfigFor } from "@/lib/cloudflare/workflow-run";
import { INPUT_MENGANTAR_PULL_RETRIES } from "@/lib/jobs/run-heavy-sync";
import { markJobFailed, startJob } from "@/lib/jobs/sync-job";
import type { SyncJobKind, SyncJobRecord, SyncJobStore } from "@/lib/jobs/types";
import { dbContext } from "@/lib/prisma";
import { resolveScalevSyncDate } from "@/lib/scalev-sync-date";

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
    if (patch.progress) row.progress = { ...patch.progress };
    return row;
  }
}

function workflowEnv() {
  const calls: { binding: string; jobId: string }[] = [];
  const make = (binding: string) => ({
    create: async (options: { params: { jobId: string } }) => {
      calls.push({ binding, jobId: options.params.jobId });
    },
  });
  const env = {
    HYPERDRIVE: { connectionString: "postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot" },
    RtsSyncWorkflow: make("RtsSyncWorkflow"),
    InputMengantarPullWorkflow: make("InputMengantarPullWorkflow"),
    ScalevSyncWorkflow: make("ScalevSyncWorkflow"),
    MengantarPickupSyncWorkflow: make("MengantarPickupSyncWorkflow"),
  } as WorkerEnv;
  return { env, calls };
}

test("fetch membungkus request di dbContext dan memutus lewat waitUntil", async () => {
  let seen: unknown = "belum";
  let disconnected = false;
  const db = {
    $disconnect: async () => {
      disconnected = true;
    },
  };
  const pending: Promise<unknown>[] = [];
  const response = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/inventory"),
    env: { HYPERDRIVE: { connectionString: "postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot" } },
    ctx: { waitUntil(promise) { pending.push(promise); } },
    openDb: () => db,
    openNext: async () => {
      seen = dbContext.getStore();
      return new Response("ok", { status: 200 });
    },
  });
  assert.equal(response.status, 200);
  assert.equal(seen, db);
  assert.equal(disconnected, false);
  assert.equal(await response.text(), "ok");
  await Promise.all(pending);
  assert.equal(disconnected, true);
});

test("scheduled memetakan cron ke kind dan membuat workflow tanpa HTTP", async () => {
  const store = new MemorySyncJobStore();
  const { env, calls } = workflowEnv();
  let fetches = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetches += 1;
    throw new Error("scheduled tidak boleh memanggil HTTP");
  }) as typeof fetch;
  const disconnects: Promise<unknown>[] = [];
  const db = { $disconnect: async () => undefined };
  try {
    for (const [cron, kind] of Object.entries(CRON_TO_KIND)) {
      await handleWorkerScheduled({ cron }, env, { waitUntil(promise) { disconnects.push(promise); } }, {
        openDb: () => db,
        startJob: (input) => startJob(input, store),
      });
      const row = store.rows.find((item) => item.kind === kind);
      assert.ok(row, kind);
      assert.equal(row.trigger, "CRON");
      assert.equal(calls.some((call) => call.binding === WORKFLOW_BINDING[kind] && call.jobId === row.id), true);
    }
    assert.equal(calls.length, 3);
    assert.equal(fetches, 0);
    const scalev = store.rows.find((row) => row.kind === "SCALEV_SYNC");
    assert.equal(scalev?.progress.wibDate, resolveScalevSyncDate(null).wibDateStr);

    const before = calls.length;
    await handleWorkerScheduled({ cron: "0 20 * * *" }, env, { waitUntil(promise) { disconnects.push(promise); } }, {
      openDb: () => db,
      startJob: (input) => startJob(input, store),
    });
    assert.equal(calls.length, before);
    assert.equal(store.rows.filter((row) => row.kind === "SCALEV_SYNC").length, 1);
    await Promise.all(disconnects);
  } finally {
    globalThis.fetch = original;
  }
});

test("peta cron sama dengan vercel.json", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8")) as {
    crons: { path: string; schedule: string }[];
  };
  assert.deepEqual(
    vercel.crons.map((cron) => cron.schedule),
    Object.keys(CRON_TO_KIND),
  );
  for (const cron of vercel.crons) {
    assert.equal(CRON_TO_PATH[cron.schedule as keyof typeof CRON_TO_PATH], cron.path);
  }
});

test("retries workflow input mengantar = 0", async () => {
  assert.equal(INPUT_MENGANTAR_PULL_RETRIES, 0);
  assert.equal(stepConfigFor("INPUT_MENGANTAR_PULL").retries.limit, 0);
  assert.equal(stepConfigFor("RTS_SYNC").retries.limit, 0);
  assert.equal(stepConfigFor("SCALEV_SYNC").retries.limit, 0);
  assert.equal(stepConfigFor("MENGANTAR_PICKUP_SYNC").retries.limit, 0);

  let seen: { name: string; limit: number } | null = null;
  await runInputMengantarWorkflow({
    async do<T>(name: string, config: { retries: { limit: number } }): Promise<T> {
      seen = { name, limit: config.retries.limit };
      return undefined as T;
    },
  }, workflowEnv().env, "job-1");
  assert.deepEqual(seen, { name: "input-mengantar-pull", limit: 0 });
});

test("output step RTS hanya cursor dan done", () => {
  const output = toRtsStepOutput("cursor-berikut", false);
  assert.deepEqual(Object.keys(output).sort(), ["cursor", "done"]);
  assert.ok(JSON.stringify(output).length < 1_048_576);
  assert.equal(isCloudflareWorker(), false);
  assert.throws(
    () => createCloudflareJobRunner("INPUT_MENGANTAR_PULL").start(async () => undefined),
    /jobId/,
  );
});

function parseJsonc(text: string): unknown {
  const withoutBlock = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const withoutLine = withoutBlock.split("\n").map((line) => {
    const masked = line.replace(/"(?:\\.|[^"\\])*"/g, (token) => " ".repeat(token.length));
    const mark = masked.indexOf("//");
    return mark === -1 ? line : line.slice(0, mark);
  }).join("\n");
  return JSON.parse(withoutLine);
}

test("cron wrangler production dan top-level kosong sampai S6", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const source = fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8");
  const wrangler = parseJsonc(source) as {
    triggers: { crons: string[] };
    hyperdrive: { binding: string; id: string }[];
    observability: { logs: { enabled: boolean }; traces: { enabled: boolean } };
    env: {
      preview: { triggers: { crons: string[] }; hyperdrive: { binding: string; id: string }[]; workflows: { binding: string; class_name: string }[]; vars?: { NEXTAUTH_URL?: string } };
      production: { triggers: { crons: string[] }; routes?: unknown };
    };
    routes?: unknown;
  };
  assert.deepEqual(wrangler.env.preview.triggers.crons, []);
  assert.deepEqual(wrangler.env.production.triggers.crons, []);
  assert.deepEqual(wrangler.triggers.crons, []);
  assert.match(source, /0 20 \* \* \*/);
  assert.match(source, /15 20 \* \* \*/);
  assert.match(source, /0 0 \* \* \*/);
  assert.equal(
    wrangler.env.preview.vars?.NEXTAUTH_URL,
    "https://stockpilot-preview.jawanimendunia.workers.dev",
  );
  assert.equal(wrangler.hyperdrive[0]?.binding, "HYPERDRIVE");
  assert.equal(wrangler.hyperdrive[0]?.id, "<HYPERDRIVE_ID_PRODUCTION>");
  assert.equal(wrangler.env.preview.hyperdrive[0]?.id, "<HYPERDRIVE_ID_PREVIEW>");
  assert.equal(wrangler.observability.logs.enabled, true);
  assert.equal(wrangler.observability.traces.enabled, false);
  assert.equal(wrangler.routes, undefined);
  assert.equal(wrangler.env.production.routes, undefined);
  const classes = wrangler.env.preview.workflows.map((row) => row.class_name);
  assert.deepEqual(classes, [
    "RtsSyncWorkflow",
    "InputMengantarPullWorkflow",
    "ScalevSyncWorkflow",
    "MengantarPickupSyncWorkflow",
  ]);
});

test("scheduled gagal create menandai job FAILED tanpa URL", async () => {
  const store = new MemorySyncJobStore();
  const { env } = workflowEnv();
  env.ScalevSyncWorkflow = {
    create: async () => {
      throw new Error("create gagal https://user:secret@mengantar.example/v1");
    },
  };
  await handleWorkerScheduled({ cron: "0 20 * * *" }, env, { waitUntil() { /* tutup */ } }, {
    openDb: () => ({ $disconnect: async () => undefined }),
    startJob: (input) => startJob(input, store),
    markFailed: (id, error) => markJobFailed(id, error, store),
  });
  const row = store.rows[0];
  assert.equal(row?.status, "FAILED");
  assert.equal(row?.error?.includes("https://"), false);
  assert.match(row?.error ?? "", /\[url\]/);
});

test("gagal membuat workflow menandai job FAILED tanpa URL", async () => {
  const store = new MemorySyncJobStore();
  const { job } = await startJob({ kind: "RTS_SYNC", trigger: "CRON" }, store);
  await assert.rejects(() => startCloudflareWorkflow({
    binding: {
      create: async () => {
        throw new Error("create gagal https://user:secret@mengantar.example/v1/orders");
      },
    },
    jobId: job.id,
    markFailed: (id, error) => markJobFailed(id, error, store),
  }));
  const saved = await store.findById(job.id);
  assert.equal(saved?.status, "FAILED");
  assert.equal(saved?.error?.includes("https://"), false);
  assert.match(saved?.error ?? "", /\[url\]/);
});

test("stream yang dibuat di dalam request tetap melihat dbContext", async () => {
  let disconnected = false;
  const db = {
    $disconnect: async () => {
      disconnected = true;
    },
  };
  let sawRequestDb = false;
  let disconnectedDuringPull = false;
  const encoder = new TextEncoder();
  let pulls = 0;
  const pending: Promise<unknown>[] = [];
  const response = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/dashboard"),
    env: { HYPERDRIVE: { connectionString: "postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot" } },
    ctx: { waitUntil(promise) { pending.push(promise); } },
    openDb: () => db,
    openNext: async () => new Response(new ReadableStream({
      async pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue(encoder.encode("dashboard"));
          return;
        }
        sawRequestDb = dbContext.getStore() === db;
        disconnectedDuringPull = disconnected;
        controller.close();
      },
    }), { status: 200, headers: { "content-type": "text/html" } }),
  });
  assert.equal(disconnected, false);
  assert.equal(await response.text(), "dashboard");
  assert.equal(sawRequestDb, true);
  assert.equal(disconnectedDuringPull, false);
  await Promise.all(pending);
  assert.equal(disconnected, true);
});

test("anggaran chunk RTS yang habis menutup job, bukan FAILED", async () => {
  const { env } = workflowEnv();
  const names: string[] = [];
  let finishCalls = 0;
  await runRtsWorkflow({
    async do(_name, _config, callback) {
      names.push(_name);
      return callback();
    },
  }, env, "job-rts", async (args) => {
    if (args.finish) {
      finishCalls += 1;
      return { cursor: null, done: true };
    }
    return { cursor: "next", done: false };
  });
  assert.equal(finishCalls, 1);
  assert.equal(names.at(-1), "rts-chunk-final");
  assert.equal(names.length, 101);
  assert.equal(names.some((name) => name === "rts-chunk-overflow"), false);
});

test("klien HTTP tidak ditutup selagi request lain masih jalan", async () => {
  let disconnected = false;
  const db = {
    $disconnect: async () => {
      disconnected = true;
    },
  };
  beginWorkerRequest();
  beginWorkerRequest();
  await finishWorkerRequest(db);
  assert.equal(disconnected, false);
  await finishWorkerRequest(db);
  assert.equal(disconnected, true);
});
