import assert from "node:assert/strict";
import test from "node:test";
import { loadInputMengantarList, type InputMengantarListDb, type InputMengantarOrderRow } from "./input-mengantar-list";

function makeRow(overrides: Partial<InputMengantarOrderRow>): InputMengantarOrderRow {
  return {
    scalevOrderId: "sc-1",
    bucket: "ready",
    runId: "run-1",
    origin: "KEDIRI",
    city: "Jakarta Selatan",
    kecamatan: "Tebet",
    pulledAt: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  };
}

test("scope=active returns empty immediately when no active run exists", async () => {
  let orderQueried = false;
  const db: InputMengantarListDb = {
    inputMengantarRun: { async findFirst() { return null; } },
    inputMengantarOrder: {
      async findMany() { orderQueried = true; return []; },
      async count() { return 0; },
      async groupBy() { return []; },
    },
  };

  const result = await loadInputMengantarList(db, { scope: "active" });
  assert.equal(orderQueried, false);
  assert.equal(result.activeRunId, null);
  assert.equal(result.lastPulledAt, null);
  assert.equal(result.counts.ready, 0);
  assert.deepEqual(result.buckets.sent, []);
});

test("scope=active queries only active run, skips kodepos query when bad_kodepos is empty, and counts send_uncertain", async () => {
  let capturedWhere: unknown;
  let kodeposQueried = false;
  const db: InputMengantarListDb = {
    inputMengantarRun: { async findFirst() { return { id: "run-active" }; } },
    inputMengantarOrder: {
      async findMany(args: { where?: unknown }) {
        capturedWhere = args.where;
        return [
          makeRow({ scalevOrderId: "o1", bucket: "ready", runId: "run-active" }),
          makeRow({ scalevOrderId: "o2", bucket: "stok_kurang", runId: "run-active" }),
        ];
      },
      async count() { return 3; },
      async groupBy() { return []; },
    },
    kodeposRef: {
      findMany() {
        kodeposQueried = true;
        return Promise.resolve([]);
      },
    } as unknown as InputMengantarListDb["kodeposRef"],
  };

  const result = await loadInputMengantarList(db, { scope: "active" });
  assert.deepEqual(capturedWhere, {
    runId: "run-active",
    bucket: { in: ["ready", "needs_review", "bad_kodepos", "stok_kurang"] },
  });
  assert.equal(kodeposQueried, false);
  assert.equal(result.counts.ready, 1);
  assert.equal(result.counts.stok_kurang, 1);
  assert.equal(result.counts.send_uncertain, 3);
  assert.equal(result.activeRunId, "run-active");
});

test("scope=history rolls up sending into send_uncertain and filters both buckets", async () => {
  let capturedFindWhere: unknown;
  const db: InputMengantarListDb = {
    inputMengantarRun: { async findFirst() { return null; } },
    inputMengantarOrder: {
      async findMany(args: { where?: unknown }) {
        capturedFindWhere = args.where;
        return [makeRow({ scalevOrderId: "u1", bucket: "send_uncertain" })];
      },
      async count() { return 4; },
      async groupBy() {
        return [
          { bucket: "send_uncertain", _count: { _all: 3 } },
          { bucket: "sending", _count: { _all: 1 } },
        ];
      },
    },
  };

  const result = await loadInputMengantarList(db, {
    scope: "history",
    bucket: "send_uncertain",
  });
  assert.deepEqual(capturedFindWhere, { bucket: { in: ["send_uncertain", "sending"] } });
  assert.equal(result.counts.send_uncertain, 4);
  assert.equal(result.buckets.send_uncertain.length, 1);
});

test("scope=history paginates, applies search filter, and returns global bucket counts", async () => {
  let capturedFindMany: Record<string, unknown> = {};
  let capturedCountWhere: unknown;
  const db: InputMengantarListDb = {
    inputMengantarRun: { async findFirst() { return null; } },
    inputMengantarOrder: {
      async findMany(args: Record<string, unknown>) {
        capturedFindMany = args;
        return [makeRow({ scalevOrderId: "sent-1", bucket: "sent", runId: "run-old" })];
      },
      async count(args: { where?: unknown }) {
        capturedCountWhere = args.where;
        return 245;
      },
      async groupBy() {
        return [
          { bucket: "sent", _count: { _all: 500 } },
          { bucket: "failed", _count: { _all: 12 } },
          { bucket: "excluded", _count: { _all: 33 } },
        ];
      },
    },
  };

  const result = await loadInputMengantarList(db, {
    scope: "history",
    bucket: "sent",
    page: 2,
    limit: 100,
    search: "Budi",
  });

  assert.equal(capturedFindMany.skip, 100);
  assert.equal(capturedFindMany.take, 100);
  assert.ok(Array.isArray((capturedCountWhere as { OR?: unknown[] }).OR));
  assert.equal(result.counts.sent, 500);
  assert.equal(result.counts.failed, 12);
  assert.equal(result.counts.excluded, 33);
  assert.equal(result.buckets.sent.length, 1);
  assert.deepEqual(result.pagination, {
    page: 2,
    limit: 100,
    total: 245,
    totalPages: 3,
  });
});

test("default fallback without scope bounds history query to MAX_HISTORY_LIMIT", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const db: InputMengantarListDb = {
    inputMengantarRun: { async findFirst() { return null; } },
    inputMengantarOrder: {
      async findMany(args: Record<string, unknown>) {
        calls.push(args);
        return [];
      },
      async count() { return 0; },
      async groupBy() { return []; },
    },
  };

  await loadInputMengantarList(db);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].take, 200);
});
