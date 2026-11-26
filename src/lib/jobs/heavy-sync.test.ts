import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { pullInputMengantar, type PullPorts } from "@/lib/input-mengantar-pull";
import { syncMengantarPickup, type MengantarOrder } from "@/lib/mengantar-pickup-sync";
import { dedupeScalevOrdersByExternalId, type ScalevOrderRaw } from "@/lib/scalev-client";
import { syncScalevDay } from "@/lib/scalev-sync-run";
import {
  handleInputMengantarPullPost,
  handleMengantarSyncGet,
  handleMengantarSyncPost,
  handleScalevSyncGet,
  handleScalevSyncPost,
  isCronAuthorized,
} from "@/lib/jobs/heavy-sync-http";
import { createJobRunner, runAttempts } from "@/lib/jobs/runner";
import {
  enqueueInputMengantarPull,
  enqueueMengantarPickupSync,
  enqueueScalevSync,
  INPUT_MENGANTAR_PULL_RETRIES,
  ScalevSyncBusyError,
} from "@/lib/jobs/run-heavy-sync";
import { STALE_AFTER_MS, type SyncJobKind, type SyncJobRecord, type SyncJobStore } from "@/lib/jobs/types";
import type { AccessSession } from "@/lib/access";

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
    return this.rows.filter((row) => row.kind === kind).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null;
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

const access = { userId: "user-1" } as AccessSession;

function cronRequest(path: string, bearer?: string): NextRequest {
  return new NextRequest(`https://stockpilot.test${path}`, {
    method: "GET",
    headers: bearer ? { authorization: `Bearer ${bearer}` } : undefined,
  });
}

test("runAttempts 0 memanggil kerja sekali, 1 mengulang sekali", async () => {
  let zero = 0;
  await assert.rejects(runAttempts(async () => {
    zero += 1;
    throw new Error("gagal");
  }, 0));
  assert.equal(zero, 1);

  let once = 0;
  await assert.rejects(runAttempts(async () => {
    once += 1;
    throw new Error("gagal");
  }, 1));
  assert.equal(once, 2);
  assert.equal(INPUT_MENGANTAR_PULL_RETRIES, 0);
});

async function withPickupEnv<T>(fn: () => Promise<T>): Promise<T> {
  const previousKey = process.env.MENGANTAR_API_KEY;
  const previousBase = process.env.MENGANTAR_BASE_URL;
  process.env.MENGANTAR_API_KEY = "test-key";
  process.env.MENGANTAR_BASE_URL = "https://mengantar.invalid";
  try {
    return await fn();
  } finally {
    if (previousKey === undefined) delete process.env.MENGANTAR_API_KEY;
    else process.env.MENGANTAR_API_KEY = previousKey;
    if (previousBase === undefined) delete process.env.MENGANTAR_BASE_URL;
    else process.env.MENGANTAR_BASE_URL = previousBase;
  }
}

test("POST tiga sync membalas 202 jobId, tanpa sesi 401", async () => {
  const seen: string[] = [];
  const deps = {
    getAccess: async () => access,
    isCronAuthorized,
    enqueuePull: async () => { seen.push("pull"); return { id: "pull-1" }; },
    enqueueScalev: async () => { seen.push("scalev"); return { id: "scalev-1" }; },
    enqueueMengantar: async () => { seen.push("mengantar"); return { id: "mengantar-1" }; },
  };
  const pull = await withPickupEnv(() => handleInputMengantarPullPost(deps));
  const scalev = await handleScalevSyncPost(new NextRequest("https://stockpilot.test/api/scalev/sync", {
    method: "POST",
    body: JSON.stringify({ date: "2026-01-15" }),
  }), deps);
  const mengantar = await withPickupEnv(() => handleMengantarSyncPost({
    ...deps,
    getAccess: async () => access,
  }));
  assert.equal(pull.status, 202);
  assert.deepEqual(await pull.json(), { jobId: "pull-1" });
  assert.equal(scalev.status, 202);
  assert.deepEqual(await scalev.json(), { jobId: "scalev-1" });
  assert.equal(mengantar.status, 202);
  assert.deepEqual(await mengantar.json(), { jobId: "mengantar-1" });
  assert.deepEqual(seen, ["pull", "scalev", "mengantar"]);

  const denied = await handleInputMengantarPullPost({ ...deps, getAccess: async () => null });
  assert.equal(denied.status, 401);
  assert.deepEqual(await denied.json(), { error: "Unauthorized" });
});

test("GET cron dengan bearer memulai job CRON, tanpa bearer 401", async () => {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "cron-s3";
  const triggers: string[] = [];
  const deps = {
    getAccess: async () => null,
    isCronAuthorized,
    enqueuePull: async () => ({ id: "unused" }),
    enqueueScalev: async (input: { trigger: string }) => { triggers.push(`scalev:${input.trigger}`); return { id: "scalev-cron" }; },
    enqueueMengantar: async (input: { trigger: string }) => { triggers.push(`mengantar:${input.trigger}`); return { id: "mengantar-cron" }; },
  };
  try {
    const noScalev = await withPickupEnv(() => handleScalevSyncGet(cronRequest("/api/scalev/sync"), deps));
    const noMengantar = await withPickupEnv(() => handleMengantarSyncGet(cronRequest("/api/mengantar/sync"), deps));
    assert.equal(noScalev.status, 401);
    assert.deepEqual(await noScalev.json(), { error: "Unauthorized" });
    assert.equal(noMengantar.status, 401);
    assert.deepEqual(await noMengantar.json(), { error: "Unauthorized" });

    const scalev = await withPickupEnv(() => handleScalevSyncGet(cronRequest("/api/scalev/sync", "cron-s3"), deps));
    const mengantar = await withPickupEnv(() => handleMengantarSyncGet(cronRequest("/api/mengantar/sync", "cron-s3"), deps));
    assert.equal(scalev.status, 202);
    assert.deepEqual(await scalev.json(), { jobId: "scalev-cron" });
    assert.equal(mengantar.status, 202);
    assert.deepEqual(await mengantar.json(), { jobId: "mengantar-cron" });
    assert.deepEqual(triggers, ["scalev:CRON", "mengantar:CRON"]);
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  }
});

test("tanggal Scalev tidak valid tidak membuat job", async () => {
  let calls = 0;
  const response = await handleScalevSyncPost(new NextRequest("https://stockpilot.test/api/scalev/sync", {
    method: "POST",
    body: JSON.stringify({ date: "bukan-tanggal" }),
  }), {
    getAccess: async () => access,
    isCronAuthorized,
    enqueuePull: async () => ({ id: "x" }),
    enqueueScalev: async () => { calls += 1; return { id: "x" }; },
    enqueueMengantar: async () => ({ id: "x" }),
  });
  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});

test("dua klik per kind hanya satu job", async () => {
  const store = new MemorySyncJobStore();
  const starts = new Map<string, number>();
  const runner = {
    start(_work: () => Promise<void>, options?: { retries?: number }) {
      const key = String(options?.retries ?? "run");
      starts.set(key, (starts.get(key) ?? 0) + 1);
    },
  };
  const pullA = await enqueueInputMengantarPull({ trigger: "MANUAL", triggeredById: "user-1", store, runner });
  const pullB = await enqueueInputMengantarPull({ trigger: "CRON", triggeredById: null, store, runner });
  const scalevA = await enqueueScalevSync({ trigger: "MANUAL", triggeredById: "user-1", dateParam: "2026-01-15", store, runner });
  const scalevB = await enqueueScalevSync({ trigger: "MANUAL", triggeredById: "user-1", dateParam: "2026-01-15", store, runner });
  const pickupA = await enqueueMengantarPickupSync({ trigger: "MANUAL", triggeredById: "user-1", store, runner });
  const pickupB = await enqueueMengantarPickupSync({ trigger: "CRON", triggeredById: null, store, runner });
  assert.equal(pullA.id, pullB.id);
  assert.equal(scalevA.id, scalevB.id);
  assert.equal(pickupA.id, pickupB.id);
  assert.equal(store.rows.length, 3);
  assert.equal(starts.get("0"), 3);
});

function inputPorts(saved: { id: string; bucket: string }[], fail: "none" | "before" | "after" = "none"): PullPorts {
  let starts = 0;
  let closes = 0;
  const active = { id: "old", status: "ACTIVE", reason: "" };
  const ports: PullPorts = {
    prisma: {
      inputMengantarOrder: {
        findMany: async () => [{ scalevOrderId: "sent-1", bucket: "sent", reviewedNotes: null }],
        upsert: async ({ where, create }: { where: { scalevOrderId: string }; create: { bucket: string } }) => {
          if (fail === "after") throw new Error("upsert gagal");
          saved.push({ id: where.scalevOrderId, bucket: create.bucket });
        },
        deleteMany: async () => ({ count: 1 }),
      },
      inputMengantarHandlerMapping: {
        findMany: async () => [{ scalevHandlerId: "h1", mengantarAssigneeId: "a1" }],
      },
      scalevStore: {
        findMany: async () => [{ id: "store-local", scalevStoreId: 9 }],
      },
    } as unknown as PrismaClient,
    listInProcessForInput: async () => {
      if (fail === "before") throw new Error("scalev gagal");
      return [
        inputOrder("ready-1", {}),
        inputOrder("kode-1", { postal: "00000" }),
        inputOrder("notes-1", { notes: "tolong cek" }),
        inputOrder("stok-1", {}),
        inputOrder("assignee-1", { handlerId: "h2" }),
        inputOrder("sent-1", {}),
      ];
    },
    listMengantarAssignees: async () => [{ _id: "a1", name: "CS Satu" }],
    classifyWithAutoScoreDetailed: async (_db, orders) => {
      const classification = new Map(orders.map((order) => [
        order.scalevOrderId,
        order.scalevOrderId === "stok-1"
          ? { status: "stok_kurang" as const, reason: "insufficient_stock" as const, note: "kurang" }
          : { status: "proceed" as const },
      ]));
      return {
        classification,
        allocations: new Map([["ready-1", { warehouseId: "wh-a", warehouseName: "Kediri", items: [] }]]),
        contendedOrderIds: new Set<string>(),
      };
    },
    validateKodeposBatch: async (_db, inputs) => inputs.map((row) => (
      row.postalCode === "00000"
        ? { valid: false, validCodes: [], suggestion: "64111", note: "salah" }
        : { valid: true, validCodes: ["64111"], suggestion: null, note: null }
    )),
    getAwaitingPackingStock: async () => new Map(),
    startInputMengantarRun: async () => {
      starts += 1;
      active.id = "new";
      active.status = "ACTIVE";
      active.reason = "manual_pull";
      return { id: "new" } as Awaited<ReturnType<NonNullable<PullPorts["startInputMengantarRun"]>>>;
    },
    saveRunAllocation: async () => undefined,
    recordUnmappedItems: async () => undefined,
    closeActiveInputMengantarRun: async (_db, reason) => {
      closes += 1;
      active.status = "CLOSED";
      active.reason = reason ?? "";
      return "new";
    },
  };
  return Object.assign(ports, { starts: () => starts, closes: () => closes, active });
}

function inputOrder(id: string, extra: { postal?: string; notes?: string; handlerId?: string }) {
  return {
    id,
    order_id: `ORD-${id}`,
    status: "in_process",
    confirmed_time: "2026-01-15T02:00:00.000Z",
    notes: extra.notes ?? null,
    destination_address: {
      name: "Penerima",
      phone: "0812",
      address: "Jl. Melati",
      province: "Jawa Timur",
      city: "Kediri",
      subdistrict: "Mojoroto",
      postal_code: extra.postal ?? "64111",
    },
    final_variants: { Kaos: 1 },
    warehouse: { name: "HAVANA STORE (KEDIRI)" },
    payment_method: "cod",
    gross_revenue: 10000,
    handler: { id: extra.handlerId ?? "h1", fullname: "CS Satu", email: "cs@example.com" },
    store: { id: 9, name: "Toko" },
  };
}

test("sync Scalev tanggal lain tidak menumpang job yang sedang jalan", async () => {
  const store = new MemorySyncJobStore();
  let starts = 0;
  const runner = { start() { starts += 1; } };
  const first = await enqueueScalevSync({
    trigger: "MANUAL",
    triggeredById: "user-1",
    dateParam: "2026-01-15",
    store,
    runner,
  });
  await assert.rejects(
    () => enqueueScalevSync({
      trigger: "MANUAL",
      triggeredById: "user-1",
      dateParam: "2026-01-14",
      store,
      runner,
    }),
    ScalevSyncBusyError,
  );
  const sameDay = await enqueueScalevSync({
    trigger: "MANUAL",
    triggeredById: "user-1",
    dateParam: "2026-01-15",
    store,
    runner,
  });
  assert.equal(sameDay.id, first.id);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0]?.progress.wibDate, "2026-01-15");
  assert.equal(starts, 1);

  const response = await handleScalevSyncPost(new NextRequest("https://stockpilot.test/api/scalev/sync", {
    method: "POST",
    body: JSON.stringify({ date: "2026-01-14" }),
  }), {
    getAccess: async () => access,
    isCronAuthorized,
    enqueuePull: async () => ({ id: "x" }),
    enqueueScalev: async () => { throw new ScalevSyncBusyError(); },
    enqueueMengantar: async () => ({ id: "x" }),
  });
  assert.equal(response.status, 409);
  const body = await response.json() as { error?: string };
  assert.match(body.error ?? "", /tanggal lain/);
});

test("cron Scalev saat tanggal lain berjalan akhirnya menjalankan tanggal cron, tidak dobel", async () => {
  const store = new MemorySyncJobStore();
  const tasks: Promise<void>[] = [];
  const runner = createJobRunner((work) => {
    tasks.push(work());
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const enteredP = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let finds = 0;
  const ports = {
    prisma: {
      scalevStore: {
        findMany: async () => {
          finds += 1;
          if (finds === 1) {
            entered();
            await gate;
          }
          return [];
        },
        count: async () => 0,
      },
    } as unknown as PrismaClient,
  };
  const manual = await enqueueScalevSync({
    trigger: "MANUAL",
    triggeredById: "user-1",
    dateParam: "2026-01-15",
    store,
    runner,
    ports,
  });
  await enteredP;
  const sameCron = await enqueueScalevSync({
    trigger: "CRON",
    triggeredById: null,
    dateParam: "2026-01-15",
    store,
    runner,
    ports,
  });
  assert.equal(sameCron.id, manual.id);
  assert.equal(store.rows.length, 1);
  await assert.rejects(
    () => enqueueScalevSync({
      trigger: "MANUAL",
      triggeredById: "user-1",
      dateParam: "2026-01-14",
      store,
      runner,
      ports,
    }),
    ScalevSyncBusyError,
  );
  const cron = await enqueueScalevSync({
    trigger: "CRON",
    triggeredById: null,
    dateParam: "2026-01-14",
    store,
    runner,
    ports,
  });
  const cronAgain = await enqueueScalevSync({
    trigger: "CRON",
    triggeredById: null,
    dateParam: "2026-01-14",
    store,
    runner,
    ports,
  });
  assert.equal(cronAgain.id, cron.id);
  assert.notEqual(cron.id, manual.id);
  assert.equal(store.rows.find((row) => row.id === cron.id)?.status, "QUEUED");
  assert.equal(store.rows.length, 2);
  assert.equal(tasks.length, 1);

  release();
  await tasks[0];
  assert.equal(tasks.length, 2);
  await tasks[1];
  const dates = store.rows.map((row) => String(row.result?.wibDate)).sort();
  assert.deepEqual(dates, ["2026-01-14", "2026-01-15"]);
  assert.equal(store.rows.filter((row) => row.status === "SUCCEEDED").length, 2);
  assert.equal(store.rows.filter((row) => row.result?.wibDate === "2026-01-14").length, 1);
});

test("manual Scalev memakai antrian tanggal yang sama, tidak menjalankan dua kali", async () => {
  const store = new MemorySyncJobStore();
  const staleAt = new Date(Date.now() - STALE_AFTER_MS - 1000);
  await store.insert({
    kind: "SCALEV_SYNC",
    status: "RUNNING",
    trigger: "MANUAL",
    triggeredById: "user-1",
    progress: { wibDate: "2026-01-15" },
    result: null,
    error: null,
    startedAt: staleAt,
    finishedAt: null,
    heartbeatAt: staleAt,
  });
  const queued = await store.insert({
    kind: "SCALEV_SYNC",
    status: "QUEUED",
    trigger: "CRON",
    triggeredById: null,
    progress: { wibDate: "2026-01-14" },
    result: null,
    error: null,
    startedAt: new Date(),
    finishedAt: null,
    heartbeatAt: new Date(),
  });
  const tasks: Promise<void>[] = [];
  const runner = createJobRunner((work) => {
    tasks.push(work());
  });
  const ports = {
    prisma: {
      scalevStore: {
        findMany: async () => [],
        count: async () => 0,
      },
    } as unknown as PrismaClient,
  };
  const manual = await enqueueScalevSync({
    trigger: "MANUAL",
    triggeredById: "user-1",
    dateParam: "2026-01-14",
    store,
    runner,
    ports,
  });
  assert.equal(manual.id, queued.id);
  assert.equal(store.rows.length, 2);
  assert.equal(store.rows.find((row) => row.id === queued.id)?.status, "RUNNING");
  assert.equal(store.rows.filter((row) => row.progress.wibDate === "2026-01-14").length, 1);
  await tasks[0];
  assert.equal(tasks.length, 1);
  assert.equal(store.rows.filter((row) => row.result?.wibDate === "2026-01-14").length, 1);
  assert.equal(store.rows.filter((row) => row.status === "QUEUED").length, 0);
});

test("hasil job tarik sama dengan fungsi lama pada fixture yang sama", async () => {
  const firstSaved: { id: string; bucket: string }[] = [];
  const direct = await pullInputMengantar(inputPorts(firstSaved));
  const secondSaved: { id: string; bucket: string }[] = [];
  const store = new MemorySyncJobStore();
  let pending = Promise.resolve();
  const runner = createJobRunner((work) => { pending = work(); });
  await enqueueInputMengantarPull({
    trigger: "MANUAL",
    triggeredById: "user-1",
    store,
    runner,
    ports: inputPorts(secondSaved),
  });
  await pending;
  const job = store.rows[0];
  assert.equal(job?.status, "SUCCEEDED");
  assert.deepEqual(job?.result?.counts, direct.counts);
  assert.equal(job?.result?.pulled, direct.pulled);
  assert.equal(job?.result?.skipped, direct.skipped);
  assert.deepEqual(direct.counts, { ready: 1, needs_review: 2, bad_kodepos: 1, stok_kurang: 1 });
  assert.equal(direct.pulled, 6);
  assert.equal(direct.skipped, 1);
  assert.deepEqual(secondSaved.map((row) => row.bucket).sort(), firstSaved.map((row) => row.bucket).sort());
});

test("tarik gagal retries 0, run ditutup sekali, tidak diulang", async () => {
  const store = new MemorySyncJobStore();
  let pending = Promise.resolve();
  const runner = createJobRunner((work) => { pending = work(); });
  const ports = inputPorts([], "after");
  const cycle = ports as PullPorts & { starts: () => number; closes: () => number; active: { status: string; reason: string } };
  await enqueueInputMengantarPull({
    trigger: "MANUAL",
    triggeredById: "user-1",
    store,
    runner,
    ports,
  });
  await pending;
  assert.equal(cycle.starts(), 1);
  assert.equal(cycle.closes(), 1);
  assert.equal(cycle.active.status, "CLOSED");
  assert.equal(cycle.active.reason, "pull_failed");
  assert.equal(store.rows[0]?.status, "FAILED");
  assert.equal(store.rows.length, 1);

  const before = inputPorts([], "before");
  const beforeCycle = before as PullPorts & { starts: () => number; closes: () => number; active: { id: string; status: string } };
  await assert.rejects(() => pullInputMengantar(before));
  assert.equal(beforeCycle.starts(), 0);
  assert.equal(beforeCycle.closes(), 0);
  assert.equal(beforeCycle.active.status, "ACTIVE");
  assert.equal(beforeCycle.active.id, "old");
});

function scalevOrder(id: number, name: string, qty: number, status = "confirmed"): ScalevOrderRaw {
  return {
    id,
    order_id: `ORD-${id}`,
    status,
    confirmed_time: "2026-01-15T02:00:00.000Z",
    final_variants: qty > 0 ? { [name]: qty } : {},
    variants: qty > 0 ? { [name]: { quantity: qty, variant_unique_id: name === "Kaos" ? "var-kaos" : "var-lain" } } : {},
    store: { id: 7, name: "Toko" },
  };
}

test("Scalev sync dua kali pada fixture yang sama tidak menggandakan sales", async () => {
  const target = new Date(Date.UTC(2026, 0, 15));
  const other = new Date(Date.UTC(2026, 0, 1));
  const daily: { productId: string; date: Date; channel: string; quantity: number }[] = [
    { productId: "prod-kaos", date: target, channel: "scalev", quantity: 99 },
    { productId: "prod-lain", date: other, channel: "scalev", quantity: 4 },
  ];
  const pending: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];
  const db = {
    scalevStore: {
      findMany: async () => [{ id: "store-1", scalevStoreId: 7, name: "Toko" }],
      count: async () => 2,
    },
    scalevMapping: {
      findMany: async () => [{
        itemName: "Kaos",
        scalevVariantUniqueId: "var-kaos",
        qtyPerOrder: 1,
        product: { id: "prod-kaos", sku: "SKU-KAOS" },
      }],
    },
    pendingScalevSale: {
      deleteMany: async ({ where }: { where: { source: string; orderDate: Date } }) => {
        const before = pending.length;
        for (let i = pending.length - 1; i >= 0; i -= 1) {
          const row = pending[i];
          if (row.source === where.source && row.orderDate.getTime() === where.orderDate.getTime()) pending.splice(i, 1);
        }
        return { count: before - pending.length };
      },
      createMany: async ({ data }: { data: typeof pending }) => { pending.push(...data); },
    },
    dailySales: {
      deleteMany: async ({ where }: { where: { channel: string; date: Date } }) => {
        const before = daily.length;
        for (let i = daily.length - 1; i >= 0; i -= 1) {
          const row = daily[i];
          if (row.channel === where.channel && row.date.getTime() === where.date.getTime()) daily.splice(i, 1);
        }
        return { count: before - daily.length };
      },
      createMany: async ({ data }: { data: typeof daily }) => { daily.push(...data); },
    },
    $transaction: async (fn: (tx: unknown) => Promise<void>) => fn(db),
  };
  const orders = [
    scalevOrder(101, "Kaos", 2),
    scalevOrder(101, "Kaos", 2),
    scalevOrder(102, "Kaos", 3),
    scalevOrder(103, "Gelang", 1),
    scalevOrder(104, "Kaos", 9, "cancelled"),
    scalevOrder(105, "Kaos", 0),
  ];
  const ports = {
    prisma: db as unknown as PrismaClient,
    listOrdersWithMeta: async () => ({
      orders,
      strategy: "cursor" as const,
      apiRequests: 1,
      fallbackPages: 0,
      retries: 0,
    }),
    saveUnmapped: async () => ({ updated: 0, created: 0 }),
    flushItem: async () => 0,
  };
  const first = await syncScalevDay("2026-01-15", ports);
  const second = await syncScalevDay("2026-01-15", ports);
  const kaos = daily.filter((row) => row.productId === "prod-kaos" && row.date.getTime() === target.getTime());
  assert.equal(kaos.length, 1);
  assert.equal(kaos[0]?.quantity, 5);
  assert.equal(daily.find((row) => row.productId === "prod-lain")?.quantity, 4);
  assert.equal(pending.length, 1);
  assert.equal(pending[0]?.quantity, 1);
  assert.deepEqual(first.ordersProcessed, second.ordersProcessed);
  assert.equal(first.processed, second.processed);
  assert.equal(first.insertedRows, 1);
  assert.equal(dedupeScalevOrdersByExternalId(orders).filter((order) => order.id === 101).length, 1);
});

test("hasil job sinkron Mengantar sama dengan fungsi lama", async () => {
  const orders: MengantarOrder[] = [
    {
      _id: "1",
      ORDER_ID: "M-1",
      cnote_no: "RESI1",
      GOODS_DESC: "Kaos (1 Pcs)",
      SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
      createdAt: "2026-01-15T02:00:00.000Z",
    },
    {
      _id: "2",
      ORDER_ID: "M-2",
      cnote_no: "",
      GOODS_DESC: "Kaos (1 Pcs)",
      SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
      createdAt: "2026-01-15T02:00:00.000Z",
    },
  ];
  const db = {
    scalevMapping: {
      findMany: async () => [{ itemName: "Kaos", qtyPerOrder: 1, product: { id: "p1", sku: "SKU" } }],
    },
    warehouse: { findMany: async () => [{ name: "Kediri", id: "wh-kediri" }] },
    outboundOrder: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
  };
  const ports = {
    prisma: db as unknown as PrismaClient,
    fetchPage: async (page: number) => (page === 1 ? orders : []),
    saveUnmapped: async () => ({ updated: 0, created: 0 }),
    processOutflow: async ({ outboundMap }: { outboundMap: Map<string, unknown> }) => ({
      pendingCreated: outboundMap.size,
      pendingSkipped: 0,
      outflowProcessed: 0,
    }),
    now: new Date("2026-01-20T00:00:00.000Z"),
  };
  const direct = await syncMengantarPickup(ports);
  const store = new MemorySyncJobStore();
  let pending = Promise.resolve();
  const runner = createJobRunner((work) => { pending = work(); });
  await enqueueMengantarPickupSync({ trigger: "MANUAL", triggeredById: "user-1", store, runner, ports });
  await pending;
  assert.equal(direct.fetched, 2);
  assert.equal(direct.upserted, 1);
  assert.equal(direct.skippedNoResi, 1);
  assert.deepEqual(store.rows[0]?.result?.upserted, direct.upserted);
  assert.deepEqual(store.rows[0]?.result?.fetched, direct.fetched);
  assert.deepEqual(store.rows[0]?.result?.skippedNoResi, direct.skippedNoResi);
});

test("estimasi memori tiga sync pada batas halaman di bawah 50 MB", () => {
  const limit = 50 * 1024 * 1024;
  const scalevOrder = {
    id: 123456,
    order_id: "ORD-123456789",
    status: "confirmed",
    confirmed_time: "2026-01-15T02:00:00.000Z",
    platform: "scalev",
    final_variants: { "Kaos Havana Lengan Pendek Navy": 2, "Celana Training Abu": 1 },
    variants: {
      "Kaos Havana Lengan Pendek Navy": { product: 10, quantity: 2, variant: 20, variant_unique_id: "var_kaos_navy_l" },
      "Celana Training Abu": { product: 11, quantity: 1, variant: 21, variant_unique_id: "var_celana_abu_m" },
    },
    store: { id: 7, name: "Havana Official" },
  };
  const inputOrder = {
    id: "6f0c3b9a-1d2e-4f5a-9b8c-7d6e5f4a3b2c",
    order_id: "INV-2026-000123",
    status: "in_process",
    confirmed_time: "2026-01-15T02:00:00.000Z",
    notes: "Tolong packing rapi, jangan dicampur parfum.",
    destination_address: {
      name: "Nama Penerima Panjang",
      phone: "081234567890",
      address: "Jl. Melati No. 18 RT 02 RW 03 Kelurahan Mojoroto Kecamatan Mojoroto",
      province: "Jawa Timur",
      city: "Kota Kediri",
      subdistrict: "Mojoroto",
      postal_code: "64111",
    },
    final_variants: { "Kaos Havana Lengan Pendek Navy": 2 },
    warehouse: { name: "HAVANA STORE (KEDIRI)" },
    payment_method: "cod",
    gross_revenue: 189000,
    handler: { id: "handler-1", fullname: "Customer Service Satu", email: "cs@example.com" },
    store: { id: 9, name: "Havana Official" },
  };
  const pickupOrder = {
    _id: "mongo-id-24-chars-long",
    ORDER_ID: "MN-123456",
    cnote_no: "JX1234567890",
    GOODS_DESC: "Kaos Havana Lengan Pendek Navy (2 Pcs), Celana Training Abu (1 Pcs)",
    SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
    createdAt: "2026-01-15T02:00:00.000Z",
  };
  const scalevBytes = Buffer.byteLength(JSON.stringify(scalevOrder));
  const inputBytes = Buffer.byteLength(JSON.stringify(inputOrder));
  const pickupBytes = Buffer.byteLength(JSON.stringify(pickupOrder));
  const scalevCap = 500 * 25;
  const pickupCap = 200 * 50;
  const report = {
    scalevBytes,
    scalevCapOrders: scalevCap,
    scalevBytesAtCap: scalevBytes * scalevCap,
    inputBytes,
    inputOrdersTo50Mb: Math.floor(limit / inputBytes),
    pickupBytes,
    pickupCapOrders: pickupCap,
    pickupBytesAtCap: pickupBytes * pickupCap,
    limit,
  };
  console.log(JSON.stringify(report));
  assert.ok(report.scalevBytesAtCap < limit);
  assert.ok(report.pickupBytesAtCap < limit);
  assert.ok(report.inputOrdersTo50Mb > 10000);
});
