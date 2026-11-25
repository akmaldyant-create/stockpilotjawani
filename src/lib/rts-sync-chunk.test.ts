import assert from "node:assert/strict";
import test from "node:test";
import { Prisma, type PrismaClient } from "@prisma/client";
import { doSync } from "./rts-sync";

const DAY_MS = 24 * 60 * 60 * 1000;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function quietDb(hooks?: {
  onFind?: (where: Record<string, unknown>) => unknown[];
  onCreate?: (data: Record<string, unknown>) => void;
  onUpsert?: (value: string) => void;
  returnLogs?: { id: string; resi: string; createdAt: Date }[];
}): PrismaClient {
  return {
    scalevMapping: { findMany: async () => [{ itemName: "TENNA", qtyPerOrder: 1, product: { id: "p1", sku: "TNA" } }] },
    warehouse: { findMany: async () => [{ id: "wh-kediri", name: "Kediri" }] },
    pendingReturn: {
      findMany: async (args: { where: Record<string, unknown> }) => hooks?.onFind?.(args.where) ?? [],
      create: async (args: { data: Record<string, unknown> }) => {
        hooks?.onCreate?.(args.data);
        return { id: "created" };
      },
      update: async () => ({ id: "updated" }),
      updateMany: async () => ({ count: 0 }),
      deleteMany: async () => ({ count: 0 }),
    },
    pendingReturnItem: { deleteMany: async () => ({ count: 0 }) },
    returnLog: { findMany: async () => hooks?.returnLogs ?? [] },
    mengantarSyncState: {
      upsert: async (args: { create: { value: string } }) => {
        hooks?.onUpsert?.(args.create.value);
        return { key: "returns_sync_last_run", value: args.create.value };
      },
    },
  } as unknown as PrismaClient;
}

async function withFetch(
  impl: (url: URL) => Response | Promise<Response>,
  run: () => Promise<void>,
): Promise<void> {
  const previousKey = process.env.MENGANTAR_API_KEY;
  const previousBase = process.env.MENGANTAR_BASE_URL;
  const original = globalThis.fetch;
  process.env.MENGANTAR_API_KEY = "test-key";
  process.env.MENGANTAR_BASE_URL = "https://mengantar.example";
  globalThis.fetch = (async (input: RequestInfo | URL) => impl(new URL(String(input)))) as typeof fetch;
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

const PAGES = [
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
      order({ _id: "stale", cnote_no: "RESID", lastStatusChange: new Date(Date.now() - 40 * DAY_MS).toISOString() }),
    ],
    nextCursor: "c2",
  },
  {
    data: [order({ _id: "c", cnote_no: "RESIC" })],
    nextCursor: "",
  },
];

function pageBody(url: URL) {
  const cursor = url.searchParams.get("cursor");
  if (!cursor) return PAGES[0];
  if (cursor === "c1") return PAGES[1];
  if (cursor === "c2") return PAGES[2];
  throw new Error(`cursor tidak dikenal: ${cursor}`);
}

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

const EXISTING = [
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

test("chunk RTS: cursor lanjut, dedup lintas chunk, dan hasil sama dengan satu tarikan", async () => {
  const urls: URL[] = [];
  const created: string[] = [];
  let stored = "";
  const db = quietDb({
    onFind: () => EXISTING,
    onCreate: (data) => created.push(String(data.resi)),
    onUpsert: (value) => {
      stored = value;
    },
  });
  const dbWide = quietDb({
    onFind: () => EXISTING,
    onCreate: () => {},
    onUpsert: () => {},
  });

  await withFetch((url) => {
    urls.push(url);
    return jsonResponse({ success: true, ...pageBody(url) });
  }, async () => {
    const chunked = await doSync({ db, pagesPerChunk: 1 });
    assert.deepEqual(urls.map((url) => url.searchParams.get("cursor")), [null, "c1", "c2"]);
    assert.deepEqual(created, ["RESIA", "RESIB"]);
    assert.equal(chunked.deleted, 0);
    assert.equal(chunked.deleteSkipped?.reason, "auto-delete-disabled");
    assert.equal(chunked.deleteSkipped?.candidates, 1);
    assert.equal(chunked.skippedStaleRts, 1);
    assert.equal(chunked.skippedNotArrived, 1);
    assert.equal(chunked.fullUpdated, 1);
    assert.deepEqual(chunked.skippedPodSummary.buckets, [
      { courier: "spx", podCode: "4001", status: "DELIVERED", count: 1 },
    ]);

    const wideUrls: URL[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      wideUrls.push(url);
      return jsonResponse({ success: true, ...pageBody(url) });
    }) as typeof fetch;
    try {
      const wide = await doSync({ db: dbWide, pagesPerChunk: 50 });
      assert.equal(wideUrls.length, 3);
      assert.deepEqual(business(wide), business(chunked));
    } finally {
      globalThis.fetch = original;
    }

    const marker = JSON.parse(stored) as Record<string, unknown>;
    assert.deepEqual(marker.skippedPodSummary, chunked.skippedPodSummary);
    assert.equal(stored.includes("http"), false);
    assert.equal(stored.includes("api/public"), false);
    assert.deepEqual(Object.keys(marker).sort(), Object.keys(business(chunked)).concat(["freshHours", "mode"]).sort());
  });
});

test("P2002 pada satu baris di chunk tidak menggagalkan baris lain", async () => {
  const created: string[] = [];
  await withFetch(() => jsonResponse({
    success: true,
    data: [
      order({ _id: "race", cnote_no: "RESIA" }),
      order({ _id: "ok", cnote_no: "RESIB" }),
    ],
    nextCursor: "",
  }), async () => {
    const result = await doSync({
      db: quietDb({
        onCreate: (data) => {
          if (data.resi === "RESIA") {
            throw new Prisma.PrismaClientKnownRequestError("Unique", { code: "P2002", clientVersion: "test" });
          }
          created.push(String(data.resi));
        },
      }),
      pagesPerChunk: 20,
    });
    assert.deepEqual(created, ["RESIB"]);
    assert.equal(result.created, 1);
    assert.equal(result.fetchComplete, true);
  });
});

test("4xx non-auth di chunk berikutnya menyimpan parsial, request pertama tetap fatal", async () => {
  const created: string[] = [];
  await withFetch((url) => {
    if (url.searchParams.get("cursor")) {
      return new Response("page x size", { status: 400 });
    }
    return jsonResponse({
      success: true,
      data: [order({ _id: "a", cnote_no: "RESIA" })],
      nextCursor: "c1",
    });
  }, async () => {
    const result = await doSync({
      db: quietDb({ onCreate: (data) => created.push(String(data.resi)) }),
      pagesPerChunk: 1,
    });
    assert.deepEqual(created, ["RESIA"]);
    assert.equal(result.fetchComplete, false);
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.created, 1);
  });

  await withFetch(() => new Response("bad config", { status: 400 }), async () => {
    await assert.rejects(() => doSync({ db: quietDb(), pagesPerChunk: 1 }));
  });
});
