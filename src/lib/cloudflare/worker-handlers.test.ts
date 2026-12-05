import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { handleWorkerFetch } from "@/lib/cloudflare/fetch-handler";
import { clientForRequest, currentExecutionContext, currentHyperdriveUrl, peekRequestDb, releaseRequestDb } from "@/lib/cloudflare/pg-pools";
import { createCloudflareJobRunner, isCloudflareWorker } from "@/lib/cloudflare/job-runner";
import { launchQueuedScalev } from "@/lib/cloudflare/scalev-follow-up";
import { handleWorkerScheduled } from "@/lib/cloudflare/scheduled";
import { claimScalevCron } from "@/lib/jobs/scalev-queue";
import { startCloudflareWorkflow } from "@/lib/cloudflare/start-workflow";
import { AUTO_RESTOCK_CRON, CRON_TO_KIND, CRON_TO_PATH, WORKFLOW_BINDING, WRANGLER_CRONS } from "@/lib/cloudflare/types";
import type { WorkerEnv } from "@/lib/cloudflare/types";
import { toRtsStepOutput } from "@/lib/cloudflare/rts-chunk";
import { markWorkflowJobFailed, runInputMengantarWorkflow, runRtsWorkflow, stepConfigFor } from "@/lib/cloudflare/workflow-run";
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

  async findQueued(kind: SyncJobKind): Promise<SyncJobRecord[]> {
    return this.rows
      .filter((row) => row.kind === kind && row.status === "QUEUED")
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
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
        claimScalev: (input) => claimScalevCron(input, store),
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
      claimScalev: (input) => claimScalevCron(input, store),
    });
    assert.equal(calls.length, before);
    assert.equal(store.rows.filter((row) => row.kind === "SCALEV_SYNC").length, 1);

    let autoRestockRuns = 0;
    let autoRestockInDbContext = false;
    await handleWorkerScheduled({ cron: AUTO_RESTOCK_CRON }, env, { waitUntil(promise) { disconnects.push(promise); } }, {
      openDb: () => db,
      runAutoRestock: async () => {
        autoRestockRuns += 1;
        autoRestockInDbContext = Boolean(dbContext.getStore());
      },
    });
    assert.equal(autoRestockRuns, 1);
    assert.equal(autoRestockInDbContext, true);
    assert.equal(calls.length, before);
    await Promise.all(disconnects);
  } finally {
    globalThis.fetch = original;
  }
});

test("peta cron sama dengan wrangler, vercel.json kosong", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8")) as {
    crons: { path: string; schedule: string }[];
  };
  assert.deepEqual(vercel.crons, []);

  const wrangler = parseJsonc(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8")) as {
    triggers: { crons: string[] };
    env: {
      preview: { triggers: { crons: string[] } };
      production: { triggers: { crons: string[] } };
    };
  };
  const schedules = [...WRANGLER_CRONS];
  assert.deepEqual(wrangler.triggers.crons, schedules);
  assert.deepEqual(wrangler.env.production.triggers.crons, schedules);
  assert.deepEqual(wrangler.env.preview.triggers.crons, []);
  for (const schedule of [...wrangler.triggers.crons, ...wrangler.env.production.triggers.crons]) {
    assert.ok(schedules.includes(schedule), schedule);
  }
  for (const schedule of schedules) {
    assert.ok(wrangler.triggers.crons.includes(schedule), schedule);
    assert.ok(wrangler.env.production.triggers.crons.includes(schedule), schedule);
  }
  assert.deepEqual(Object.keys(CRON_TO_PATH), schedules);
  assert.equal(CRON_TO_PATH["0 20 * * *"], "/api/scalev/sync");
  assert.equal(CRON_TO_PATH["15 20 * * *"], "/api/mengantar/sync");
  assert.equal(CRON_TO_PATH["0 0 * * *"], "/api/mengantar/returns/sync");
  assert.equal(CRON_TO_PATH["0 3,6,11 * * *"], "/api/rop/sync-restock");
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

test("cron wrangler production dan top-level sama dengan CRON_TO_KIND", () => {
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
  const schedules = [...WRANGLER_CRONS];
  assert.deepEqual(wrangler.env.preview.triggers.crons, []);
  assert.deepEqual(wrangler.env.production.triggers.crons, schedules);
  assert.deepEqual(wrangler.triggers.crons, schedules);
  assert.match(source, /0 20 \* \* \*/);
  assert.match(source, /15 20 \* \* \*/);
  assert.match(source, /0 0 \* \* \*/);
  assert.match(source, /0 3,6,11 \* \* \*/);
  assert.equal(
    wrangler.env.preview.vars?.NEXTAUTH_URL,
    "https://stockpilot-preview.jawanimendunia.workers.dev",
  );
  assert.equal(wrangler.hyperdrive[0]?.binding, "HYPERDRIVE");
  assert.equal(wrangler.hyperdrive[0]?.id, "7897d3422ce44775acb54d00a7cfaf36");
  assert.equal(wrangler.env.preview.hyperdrive[0]?.id, "37fa2fa9907e47f197de784b91960947");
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
    claimScalev: (input) => claimScalevCron(input, store),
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

const HYPERDRIVE_URL = "postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot";

function workerEnv() {
  return { HYPERDRIVE: { connectionString: HYPERDRIVE_URL } };
}

test("batal di tengah stream menutup klien dan request berikut tidak berbagi objek", async () => {
  const created: { id: number; disconnected: boolean }[] = [];
  const makeDb = () => {
    const db = {
      id: created.length + 1,
      disconnected: false,
      async $disconnect() {
        db.disconnected = true;
      },
    };
    created.push(db);
    return db;
  };

  const pending1: Promise<unknown>[] = [];
  const ctx1 = {
    waitUntil(promise: Promise<unknown>) {
      pending1.push(promise);
    },
  };
  const ac = new AbortController();
  let releasePull: () => void = () => {};
  const blocked = new Promise<void>((resolve) => {
    releasePull = resolve;
  });
  let pulls = 0;
  const response1 = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/api/inventory", { signal: ac.signal }),
    env: workerEnv(),
    ctx: ctx1,
    openDb: () => makeDb(),
    openNext: async () => new Response(new ReadableStream({
      async pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue(new TextEncoder().encode("sebagian"));
          return;
        }
        await blocked;
        controller.close();
      },
    })),
  });

  const reader = response1.body?.getReader();
  assert.ok(reader);
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), "sebagian");
  assert.equal(created[0]?.disconnected, false);
  ac.abort();
  await reader.cancel();
  await Promise.all(pending1);
  assert.equal(created[0]?.disconnected, true);
  assert.equal(peekRequestDb(ctx1), undefined);

  const pending2: Promise<unknown>[] = [];
  const ctx2 = {
    waitUntil(promise: Promise<unknown>) {
      pending2.push(promise);
    },
  };
  const started = Date.now();
  const response2 = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/api/inventory"),
    env: workerEnv(),
    ctx: ctx2,
    openDb: () => makeDb(),
    openNext: async () => new Response("ok", { status: 200 }),
  });
  assert.equal(response2.status, 200);
  assert.equal(await response2.text(), "ok");
  await Promise.all(pending2);
  assert.ok(Date.now() - started < 1_000, "request kedua menunggu klien request yang dibatalkan");
  assert.notEqual(created[0], created[1]);
  assert.equal(created[1]?.disconnected, true);
  assert.equal(peekRequestDb(ctx2), undefined);
  releasePull();
});

test("dua request bersamaan menutup kliennya sendiri", async () => {
  const pendingA: Promise<unknown>[] = [];
  const pendingB: Promise<unknown>[] = [];
  const ctxA = { waitUntil(promise: Promise<unknown>) { pendingA.push(promise); } };
  const ctxB = { waitUntil(promise: Promise<unknown>) { pendingB.push(promise); } };
  let pullsA = 0;
  let releaseA: () => void = () => {};
  const gateA = new Promise<void>((resolve) => {
    releaseA = resolve;
  });
  const dbA = { id: "a", disconnected: false, async $disconnect() { dbA.disconnected = true; } };
  const dbB = { id: "b", disconnected: false, async $disconnect() { dbB.disconnected = true; } };

  const responseA = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/dashboard"),
    env: workerEnv(),
    ctx: ctxA,
    openDb: () => dbA,
    openNext: async () => new Response(new ReadableStream({
      async pull(controller) {
        pullsA += 1;
        if (pullsA === 1) {
          controller.enqueue(new TextEncoder().encode("a"));
          return;
        }
        await gateA;
        controller.close();
      },
    })),
  });
  const responseB = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/api/inventory"),
    env: workerEnv(),
    ctx: ctxB,
    openDb: () => dbB,
    openNext: async () => new Response("b", { status: 200 }),
  });

  assert.notEqual(peekRequestDb(ctxA), peekRequestDb(ctxB));
  assert.equal(await responseB.text(), "b");
  await Promise.all(pendingB);
  assert.equal(dbB.disconnected, true);
  assert.equal(dbA.disconnected, false);

  releaseA();
  assert.equal(await responseA.text(), "a");
  await Promise.all(pendingA);
  assert.equal(dbA.disconnected, true);
});

test("request kedua tidak menunggu disconnect request pertama yang menggantung", async () => {
  const ctx1 = {};
  let releaseFirst: () => void = () => {};
  const hung = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const db1 = { $disconnect: () => hung };
  clientForRequest(ctx1, () => db1);
  const closing = releaseRequestDb(ctx1);

  const ctx2 = {};
  let secondDisconnected = false;
  const db2 = {
    $disconnect: async () => {
      secondDisconnected = true;
    },
  };
  assert.equal(clientForRequest(ctx2, () => db2), db2);
  const started = Date.now();
  await releaseRequestDb(ctx2);
  assert.equal(secondDisconnected, true);
  assert.ok(Date.now() - started < 500);
  assert.equal(peekRequestDb(ctx1), undefined);
  assert.equal(peekRequestDb(ctx2), undefined);
  releaseFirst();
  await closing;
});

test("openNext yang melempar tetap menutup klien", async () => {
  let disconnected = false;
  const pending: Promise<unknown>[] = [];
  await assert.rejects(() => handleWorkerFetch({
    request: new Request("https://stockpilot.test/api/inventory"),
    env: workerEnv(),
    ctx: { waitUntil(promise) { pending.push(promise); } },
    openDb: () => ({
      async $disconnect() {
        disconnected = true;
      },
    }),
    openNext: async () => {
      throw new Error("handler gagal");
    },
  }), /handler gagal/);
  assert.equal(disconnected, true);
  await Promise.all(pending);
});

test("klien yang dibuat setelah abort tetap ditutup", async () => {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
  };
  const ac = new AbortController();
  const db = {
    disconnected: false,
    async $disconnect() {
      db.disconnected = true;
    },
  };
  const response = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/api/inventory", { signal: ac.signal }),
    env: workerEnv(),
    ctx,
    openNext: async () => {
      ac.abort();
      await Promise.resolve();
      clientForRequest(ctx, () => db);
      return new Response("ok", { status: 200 });
    },
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
  await Promise.all(pending);
  assert.equal(db.disconnected, true);
  assert.equal(peekRequestDb(ctx), undefined);
});

test("dua request bersamaan lewat getter konteks tidak berbagi klien", async () => {
  const als = new AsyncLocalStorage<{ ctx: object }>();
  const symbol = Symbol.for("__cloudflare-context__");
  const previous = Object.getOwnPropertyDescriptor(globalThis, symbol);
  Object.defineProperty(globalThis, symbol, {
    configurable: true,
    get() {
      return als.getStore();
    },
  });
  try {
    const ctxA = {};
    const ctxB = {};
    const [clientA, clientB] = await Promise.all([
      als.run({ ctx: ctxA }, async () => {
        await Promise.resolve();
        const ctx = currentExecutionContext();
        assert.equal(ctx, ctxA);
        return clientForRequest(ctx!, () => ({ id: "a", async $disconnect() {} }));
      }),
      als.run({ ctx: ctxB }, async () => {
        await Promise.resolve();
        const ctx = currentExecutionContext();
        assert.equal(ctx, ctxB);
        return clientForRequest(ctx!, () => ({ id: "b", async $disconnect() {} }));
      }),
    ]);
    assert.notEqual(clientA, clientB);
    assert.equal(peekRequestDb(ctxA), clientA);
    assert.equal(peekRequestDb(ctxB), clientB);
  } finally {
    if (previous) Object.defineProperty(globalThis, symbol, previous);
    else delete (globalThis as Record<symbol, unknown>)[symbol];
  }
});

test("tidak ada pool bersama di globalThis", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const pools = fs.readFileSync(path.join(root, "src/lib/cloudflare/pg-pools.ts"), "utf8");
  const prisma = fs.readFileSync(path.join(root, "src/lib/prisma.ts"), "utf8");
  for (const source of [pools, prisma]) {
    assert.equal(source.includes("__spDb"), false);
    assert.equal(source.includes("__spInflight"), false);
    assert.equal(source.includes("__spHttpPools"), false);
  }
  const state = globalThis as { __spDb?: unknown; __spInflight?: unknown; __spHttpPools?: unknown };
  assert.equal(state.__spDb, undefined);
  assert.equal(state.__spInflight, undefined);
  assert.equal(state.__spHttpPools, undefined);
});

test("wrangler tidak menyisakan placeholder dan preview terpisah dari produksi", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const source = fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8");
  assert.equal(/<[^>\n]+>/.test(source), false);
  const wrangler = parseJsonc(source) as {
    triggers: { crons: string[] };
    hyperdrive: { id: string }[];
    observability: { traces: { enabled: boolean } };
    vars: {
      INPUT_MENGANTAR_SEND_ENABLED: string;
      STOCKPILOT_JDM_WRITE_MODE: string;
      SUPABASE_URL: string;
      SCALEV_API_URL: string;
    };
    env: {
      preview: {
        triggers: { crons: string[] };
        hyperdrive: { id: string }[];
        observability: { traces: { enabled: boolean } };
        vars: {
          INPUT_MENGANTAR_SEND_ENABLED: string;
          STOCKPILOT_JDM_WRITE_MODE: string;
          SUPABASE_URL: string;
        };
      };
      production: {
        triggers: { crons: string[] };
        hyperdrive: { id: string }[];
        vars: { INPUT_MENGANTAR_SEND_ENABLED: string; STOCKPILOT_JDM_WRITE_MODE: string };
      };
    };
  };
  assert.equal(wrangler.vars.INPUT_MENGANTAR_SEND_ENABLED, "1");
  assert.equal(wrangler.vars.STOCKPILOT_JDM_WRITE_MODE, "live");
  assert.equal(wrangler.vars.SCALEV_API_URL, "https://api.scalev.com/v3");
  assert.equal(wrangler.env.preview.vars.INPUT_MENGANTAR_SEND_ENABLED, "0");
  assert.equal(wrangler.env.preview.vars.STOCKPILOT_JDM_WRITE_MODE, "dry-run");
  assert.equal(wrangler.env.production.vars.INPUT_MENGANTAR_SEND_ENABLED, "1");
  assert.equal(wrangler.env.production.vars.STOCKPILOT_JDM_WRITE_MODE, "live");
  assert.equal(wrangler.hyperdrive[0]?.id, wrangler.env.production.hyperdrive[0]?.id);
  assert.notEqual(wrangler.hyperdrive[0]?.id, wrangler.env.preview.hyperdrive[0]?.id);
  assert.match(wrangler.vars.SUPABASE_URL, /zxwvupdpgiqfkolsdkti/);
  assert.match(wrangler.env.preview.vars.SUPABASE_URL, /ltouteulrkrmqtrjnkgj/);
  const schedules = [...WRANGLER_CRONS];
  assert.deepEqual(wrangler.triggers.crons, schedules);
  assert.deepEqual(wrangler.env.preview.triggers.crons, []);
  assert.deepEqual(wrangler.env.production.triggers.crons, schedules);
  assert.equal(wrangler.observability.traces.enabled, false);
  assert.equal(wrangler.env.preview.observability.traces.enabled, false);
});

test("placement region dan manifest lewat proxy di preview serta production", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const wrangler = parseJsonc(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8")) as {
    placement: { region?: string; mode?: string };
    assets: { run_worker_first?: string[]; html_handling?: string; not_found_handling?: string };
    routes?: unknown;
    triggers: { crons: string[] };
    observability: { traces: { enabled: boolean } };
    env: {
      preview: {
        placement: { region?: string; mode?: string };
        assets: { run_worker_first?: string[]; html_handling?: string; not_found_handling?: string };
        triggers: { crons: string[] };
        routes?: unknown;
        observability: { traces: { enabled: boolean } };
      };
      production: {
        placement: { region?: string; mode?: string };
        assets: { run_worker_first?: string[]; html_handling?: string; not_found_handling?: string };
        triggers: { crons: string[] };
        routes?: unknown;
        observability: { traces: { enabled: boolean } };
      };
    };
  };
  const region = { region: "aws:ap-southeast-1" };
  assert.deepEqual(wrangler.placement, region);
  assert.deepEqual(wrangler.env.preview.placement, region);
  assert.deepEqual(wrangler.env.production.placement, region);
  for (const assets of [wrangler.assets, wrangler.env.preview.assets, wrangler.env.production.assets]) {
    assert.deepEqual(assets.run_worker_first, ["/manifest.json"]);
    assert.equal(assets.html_handling, "none");
    assert.equal(assets.not_found_handling, "none");
  }
  const schedules = [...WRANGLER_CRONS];
  assert.deepEqual(wrangler.triggers.crons, schedules);
  assert.deepEqual(wrangler.env.preview.triggers.crons, []);
  assert.deepEqual(wrangler.env.production.triggers.crons, schedules);
  assert.equal(wrangler.observability.traces.enabled, false);
  assert.equal(wrangler.env.preview.observability.traces.enabled, false);
  assert.equal(wrangler.env.production.observability.traces.enabled, false);
  assert.equal(wrangler.routes, undefined);
  assert.equal(wrangler.env.preview.routes, undefined);
  assert.equal(wrangler.env.production.routes, undefined);

  const proxy = fs.readFileSync(path.join(root, "src/proxy.ts"), "utf8");
  const literal = proxy.match(/matcher:\s*\[[\s\S]*?"([^"]+)"/)?.[1];
  assert.ok(literal);
  const matcher = new RegExp(JSON.parse(`"${literal}"`));
  assert.equal(matcher.test("/manifest.json"), true);
  assert.equal(matcher.test("/icon-192.png"), false);
  assert.equal(matcher.test("/favicon.ico"), false);
  assert.equal(matcher.test("/logo.svg"), false);
});

test("cron Scalev mengantre saat tanggal lain berjalan, lalu workflow dibuat sekali", async () => {
  const store = new MemorySyncJobStore();
  const now = new Date();
  const running = await store.insert({
    kind: "SCALEV_SYNC",
    status: "RUNNING",
    trigger: "MANUAL",
    triggeredById: "user-1",
    progress: { wibDate: "1999-01-01" },
    result: null,
    error: null,
    startedAt: now,
    finishedAt: null,
    heartbeatAt: now,
  });
  const { env, calls } = workflowEnv();
  const deps = {
    openDb: () => ({ $disconnect: async () => undefined }),
    claimScalev: (input: { wibDate: string }) => claimScalevCron(input, store),
  };
  await handleWorkerScheduled({ cron: "0 20 * * *" }, env, { waitUntil() { /* tutup */ } }, deps);
  const queued = store.rows.find((row) => row.status === "QUEUED");
  assert.ok(queued);
  assert.equal(queued?.trigger, "CRON");
  assert.equal(queued?.progress.wibDate, resolveScalevSyncDate(null).wibDateStr);
  assert.notEqual(queued?.progress.wibDate, "1999-01-01");
  assert.equal(calls.length, 0);

  await handleWorkerScheduled({ cron: "0 20 * * *" }, env, { waitUntil() { /* tutup */ } }, deps);
  assert.equal(store.rows.filter((row) => row.status === "QUEUED").length, 1);
  assert.equal(calls.length, 0);

  await store.update(running.id, { status: "SUCCEEDED", finishedAt: new Date() });
  await launchQueuedScalev(env, store);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.jobId, queued?.id);
  assert.equal(store.rows.find((row) => row.id === queued?.id)?.status, "RUNNING");
  await launchQueuedScalev(env, store);
  assert.equal(calls.length, 1);
});

test("currentHyperdriveUrl membaca HYPERDRIVE dari __cloudflare-context__ meski DATABASE_URL berbeda", () => {
  const symbol = Symbol.for("__cloudflare-context__");
  const previousDesc = Object.getOwnPropertyDescriptor(globalThis, symbol);
  const previousDbUrl = process.env.DATABASE_URL;
  let store: { env?: { HYPERDRIVE?: { connectionString?: string } } } | undefined;
  Object.defineProperty(globalThis, symbol, {
    configurable: true,
    get() {
      return store;
    },
  });
  try {
    assert.equal(currentHyperdriveUrl(), undefined);
    process.env.DATABASE_URL = "postgresql://secret-user:secret-pass@db.example/postgres";
    store = { env: { HYPERDRIVE: { connectionString: "postgresql://postgres:hd@id.hyperdrive.local:5432/postgres" } } };
    assert.equal(currentHyperdriveUrl(), "postgresql://postgres:hd@id.hyperdrive.local:5432/postgres");
    store = { env: {} };
    assert.equal(currentHyperdriveUrl(), undefined);
  } finally {
    if (previousDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDbUrl;
    if (previousDesc) Object.defineProperty(globalThis, symbol, previousDesc);
    else delete (globalThis as Record<symbol, unknown>)[symbol];
  }
});

test("runRtsWorkflow memakai fallback DATABASE_URL saat markJobFailed lewat Hyperdrive gagal", async () => {
  const { env } = workflowEnv();
  env.DATABASE_URL = "postgresql://fallback:pass@db.example/postgres";
  const now = new Date();
  const updates: Array<Record<string, unknown>> = [];
  const scratchDeletes: string[] = [];
  const openedUrls: string[] = [];
  let disconnectedCount = 0;

  const openDb = (connectionString: string) => {
    openedUrls.push(connectionString);
    const isHyperdrive = connectionString === env.HYPERDRIVE.connectionString;
    return {
      syncJob: {
        findUnique: async ({ where }: { where: { id: string } }) => {
          if (isHyperdrive) throw new Error("Authentication failed against database server");
          return {
            id: where.id,
            kind: "RTS_SYNC",
            status: "RUNNING",
            trigger: "MANUAL",
            triggeredById: null,
            progress: {},
            result: null,
            error: null,
            startedAt: now,
            finishedAt: null,
            heartbeatAt: now,
          };
        },
        update: async ({ data }: { data: Record<string, unknown> }) => {
          updates.push(data);
          return {
            id: "job-fallback-1",
            kind: "RTS_SYNC",
            status: "FAILED",
            trigger: "MANUAL",
            triggeredById: null,
            progress: {},
            result: null,
            error: typeof data.error === "string" ? data.error : null,
            startedAt: now,
            finishedAt: now,
            heartbeatAt: now,
          };
        },
      },
      mengantarSyncState: {
        deleteMany: async ({ where }: { where: { key: { startsWith: string } } }) => {
          if (isHyperdrive) throw new Error("Hyperdrive tidak bisa cleanup");
          scratchDeletes.push(where.key.startsWith);
          return { count: 1 };
        },
      },
      $disconnect: async () => {
        disconnectedCount += 1;
        if (isHyperdrive) throw new Error("disconnect error tidak boleh menutupi error asli");
      },
    };
  };

  await assert.rejects(
    () =>
      runRtsWorkflow(
        {
          async do<T>(_name: string, _config: unknown, callback: () => Promise<T>): Promise<T> {
            return callback();
          },
        },
        env,
        "job-fallback-1",
        async () => {
          throw new Error("Scalev API /orders timeout setelah 25000ms");
        },
        openDb,
      ),
    /Scalev API \/orders timeout setelah 25000ms/,
  );

  assert.deepEqual(openedUrls, [env.HYPERDRIVE.connectionString, env.DATABASE_URL]);
  assert.equal(disconnectedCount, 2);
  assert.equal(updates.length, 1);
  assert.equal(updates[0]?.status, "FAILED");
  assert.equal(updates[0]?.error, "Scalev API /orders timeout setelah 25000ms");
  assert.deepEqual(scratchDeletes, ["rts-scratch:job-fallback-1:"]);
});

test("runInputMengantarWorkflow tetap menandai FAILED via fallback bila setup openDb Hyperdrive melempar", async () => {
  const { env } = workflowEnv();
  env.DATABASE_URL = "postgresql://fallback:pass@db.example/postgres";
  const now = new Date();
  const updates: Array<Record<string, unknown>> = [];

  await assert.rejects(
    () =>
      runInputMengantarWorkflow(
        {
          async do<T>(_name: string, _config: unknown, callback: () => Promise<T>): Promise<T> {
            return callback();
          },
        },
        env,
        "job-setup-fail",
        (connectionString) => {
          if (connectionString === env.HYPERDRIVE.connectionString) {
            throw new Error("Hyperdrive init gagal");
          }
          return {
            syncJob: {
              findUnique: async ({ where }: { where: { id: string } }) => ({
                id: where.id,
                kind: "INPUT_MENGANTAR_PULL",
                status: "RUNNING",
                trigger: "MANUAL",
                triggeredById: null,
                progress: {},
                result: null,
                error: null,
                startedAt: now,
                finishedAt: null,
                heartbeatAt: now,
              }),
              update: async ({ data }: { data: Record<string, unknown> }) => {
                updates.push(data);
                return {
                  id: "job-setup-fail",
                  kind: "INPUT_MENGANTAR_PULL",
                  status: "FAILED",
                  trigger: "MANUAL",
                  triggeredById: null,
                  progress: {},
                  result: null,
                  error: typeof data.error === "string" ? data.error : null,
                  startedAt: now,
                  finishedAt: now,
                  heartbeatAt: now,
                };
              },
            },
            $disconnect: async () => undefined,
          };
        },
      ),
    /Hyperdrive init gagal/,
  );

  assert.equal(updates.length, 1);
  assert.equal(updates[0]?.status, "FAILED");
  assert.equal(updates[0]?.error, "Hyperdrive init gagal");
});

test("markWorkflowJobFailed tidak melempar saat Hyperdrive dan fallback sama-sama gagal", async () => {
  const { env } = workflowEnv();
  env.DATABASE_URL = "postgresql://fallback:pass@db.example/postgres";
  const previousDbUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "";
  const brokenDb = {
    syncJob: {
      findUnique: async () => {
        throw new Error("DB down");
      },
    },
    $disconnect: async () => undefined,
  };
  try {
    await dbContext.run(brokenDb as unknown as import("@prisma/client").PrismaClient, async () => {
      await markWorkflowJobFailed(env, "job-x", new Error("original error"), () => brokenDb);
    });
  } finally {
    if (previousDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDbUrl;
  }
});
