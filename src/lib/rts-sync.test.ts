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
  onDelete?: () => void;
  onCreate?: (data: Record<string, unknown>) => void;
  onUpsert?: (value: string) => void;
  returnLogs?: { id: string; resi: string; createdAt: Date }[];
  mappings?: { itemName: string; qtyPerOrder: number; product: { id: string; sku: string } }[];
  warehouses?: { id: string; name: string }[];
}): PrismaClient {
  return {
    scalevMapping: {
      findMany: async () => hooks?.mappings ?? [],
    },
    warehouse: {
      findMany: async () => hooks?.warehouses ?? [],
    },
    pendingReturn: {
      findMany: async (args: { where: Record<string, unknown> }) => hooks?.onFind?.(args.where) ?? [],
      create: async (args: { data: Record<string, unknown> }) => {
        hooks?.onCreate?.(args.data);
        return { id: "created" };
      },
      update: async () => ({ id: "updated" }),
      updateMany: async () => ({ count: 0 }),
      deleteMany: async () => {
        hooks?.onDelete?.();
        return { count: 1 };
      },
    },
    pendingReturnItem: {
      deleteMany: async () => ({ count: 0 }),
    },
    returnLog: {
      findMany: async () => hooks?.returnLogs ?? [],
    },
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

test("sync harian menarik category=rts tanpa dateRange", async () => {
  const urls: URL[] = [];
  await withFetch((url) => {
    urls.push(url);
    return jsonResponse({ success: true, data: [], nextCursor: "" });
  }, async () => {
    const result = await doSync({ db: quietDb() });
    assert.equal(result.mode, "incremental");
    assert.equal(result.deleted, 0);
    assert.equal(urls.length, 1);
    assert.equal(urls[0].searchParams.get("category"), "rts");
    assert.equal(urls[0].searchParams.has("dateRange"), false);
    assert.equal(urls[0].searchParams.get("size"), "100");
  });
});

test("backfill memakai cutoff apa adanya, tidak dipotong 30 hari", async () => {
  const cutoff = new Date("2026-04-01T00:00:00.000Z");
  const urls: URL[] = [];
  await withFetch((url) => {
    urls.push(url);
    return jsonResponse({ success: true, data: [], nextCursor: "" });
  }, async () => {
    await doSync({ backfill: true, backfillCutoff: cutoff, db: quietDb() });
    const raw = urls[0].searchParams.get("dateRange");
    assert.ok(raw);
    const range = JSON.parse(raw) as { startDate: string; endDate: string };
    assert.equal(range.startDate, cutoff.toISOString());
    const spanDays = (Date.parse(range.endDate) - Date.parse(range.startDate)) / DAY_MS;
    assert.ok(spanDays > 30);
    assert.ok(Math.abs(Date.parse(range.endDate) - Date.now()) < 5_000);
  });
});

test("ringkasan skip spx masuk ke marker sync tanpa membuat PendingReturn", async () => {
  let stored = "";
  const orders = [
    { _id: "spx-1", cnote_no: "SPX1", courier: "spx", pod_code: "RTS", status: "RTS", SHIPPER_NAME: "HAVANA STORE (KEDIRI)", GOODS_DESC: "TENNA (1 Pcs)" },
    { _id: "spx-2", cnote_no: "SPX2", courier: "spx", pod_code: "RTS", status: "RTS", SHIPPER_NAME: "HAVANA STORE (KEDIRI)", GOODS_DESC: "TENNA (1 Pcs)" },
    { _id: "jne-1", cnote_no: "JNE1", courier: "JNE", pod_code: "CR1", status: "active", SHIPPER_NAME: "HAVANA STORE (KEDIRI)", GOODS_DESC: "TENNA (1 Pcs)" },
  ];
  await withFetch(() => jsonResponse({ success: true, data: orders, nextCursor: "" }), async () => {
    const result = await doSync({
      db: quietDb({
        onUpsert: (value) => {
          stored = value;
        },
        onCreate: () => {
          throw new Error("spx tidak boleh dibuat");
        },
      }),
    });
    assert.equal(result.created, 0);
    assert.equal(result.skippedNotArrived, 3);
    assert.deepEqual(result.skippedPodSummary.buckets, [
      { courier: "spx", podCode: "RTS", status: "RTS", count: 2 },
      { courier: "JNE", podCode: "CR1", status: "active", count: 1 },
    ]);
    const marker = JSON.parse(stored) as { skippedPodSummary: typeof result.skippedPodSummary };
    assert.deepEqual(marker.skippedPodSummary, result.skippedPodSummary);
    assert.equal(stored.includes("http"), false);
    assert.equal(stored.includes("api/public"), false);
  });
});

test("spx 6003 RTS dibuat dan 4001 DELIVERED tetap di ringkasan skip", async () => {
  const created: string[] = [];
  const orders = [
    {
      _id: "spx-ok",
      cnote_no: "SPXOK",
      courier: "spx",
      pod_code: "6003",
      status: "RTS",
      SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
      GOODS_DESC: "TENNA (1 Pcs)",
      lastStatusChange: new Date().toISOString(),
    },
    {
      _id: "spx-no",
      cnote_no: "SPXNO",
      courier: "spx",
      pod_code: "4001",
      status: "DELIVERED",
      SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
      GOODS_DESC: "TENNA (1 Pcs)",
    },
  ];
  await withFetch(() => jsonResponse({ success: true, data: orders, nextCursor: "" }), async () => {
    const result = await doSync({
      db: quietDb({
        mappings: [{ itemName: "TENNA", qtyPerOrder: 1, product: { id: "p1", sku: "TNA" } }],
        warehouses: [{ id: "wh-kediri", name: "Kediri" }],
        onCreate: (data) => created.push(String(data.resi)),
      }),
    });
    assert.deepEqual(created, ["SPXOK"]);
    assert.equal(result.created, 1);
    assert.equal(result.skippedNotArrived, 1);
    assert.deepEqual(result.skippedPodSummary.buckets, [
      { courier: "spx", podCode: "4001", status: "DELIVERED", count: 1 },
    ]);
  });
});

test("create yang bentrok resi unik tidak menggagalkan sync", async () => {
  const order = {
    _id: "jne-race",
    cnote_no: "3572000000000001",
    GOODS_DESC: "TENNA (1 Pcs)",
    SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
    courier: "JNE",
    pod_code: "R10",
    status: "RTS",
    lastStatusChange: new Date().toISOString(),
  };
  await withFetch(() => jsonResponse({ success: true, data: [order], nextCursor: "" }), async () => {
    const result = await doSync({
      db: quietDb({
        mappings: [{ itemName: "TENNA", qtyPerOrder: 1, product: { id: "p1", sku: "TNA" } }],
        warehouses: [{ id: "wh-kediri", name: "Kediri" }],
        onCreate: () => {
          throw new Prisma.PrismaClientKnownRequestError("Unique", { code: "P2002", clientVersion: "test" });
        },
      }),
    });
    assert.equal(result.created, 0);
    assert.equal(result.skippedNotArrived, 0);
  });
});

test("resi 3067662600783097 yang belum di-scan tidak dihapus saat absen dari fetch", async () => {
  let deleted = 0;
  const wheres: Record<string, unknown>[] = [];
  await withFetch(() => jsonResponse({ success: true, data: [], nextCursor: "" }), async () => {
    const result = await doSync({
      db: quietDb({
        onFind: (where) => {
          wheres.push(where);
          assert.equal("syncedAt" in where, false);
          assert.ok(where.arrivedAt);
          return [{ id: "pr-3067", resi: "3067662600783097" }];
        },
        onDelete: () => {
          deleted += 1;
        },
      }),
    });
    assert.equal(deleted, 0);
    assert.equal(result.deleted, 0);
    assert.equal(result.deleteSkipped?.candidates, 1);
    assert.equal(result.deleteSkipped?.reason, "auto-delete-disabled");
    assert.equal(wheres.length, 1);
  });
});

test("RTS lebih dari 30 hari tidak dibuat, kecuali sudah ada ReturnLog", async () => {
  const created: Record<string, unknown>[] = [];
  const order = {
    _id: "old-1",
    cnote_no: "'oldresi1",
    GOODS_DESC: "TENNA (1 Pcs)",
    SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
    courier: "JNE",
    pod_code: "R10",
    status: "RTS",
    lastStatusChange: new Date(Date.now() - 40 * DAY_MS).toISOString(),
  };
  const shared = {
    mappings: [{ itemName: "TENNA", qtyPerOrder: 1, product: { id: "p1", sku: "TNA" } }],
    warehouses: [{ id: "wh-kediri", name: "Kediri" }],
    onCreate: (data: Record<string, unknown>) => created.push(data),
  };
  await withFetch(() => jsonResponse({ success: true, data: [order], nextCursor: "" }), async () => {
    const skipped = await doSync({ db: quietDb(shared) });
    assert.equal(skipped.skippedStaleRts, 1);
    assert.equal(created.length, 0);

    const loggedAt = new Date("2026-11-01T00:00:00.000Z");
    const kept = await doSync({
      db: quietDb({
        ...shared,
        returnLogs: [{ id: "log-1", resi: "OLDRESI1", createdAt: loggedAt }],
      }),
    });
    assert.equal(kept.created, 1);
    assert.equal(created[0]?.resi, "OLDRESI1");
    assert.equal(created[0]?.receivedReturnLogId, "log-1");
  });
});
