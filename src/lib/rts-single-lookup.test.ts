import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import type { AccessSession } from "./access";
import { resolveReturnLookup, type ReturnLookupDb } from "./rts-single-lookup";

const SECRET = "test-mengantar-key";
const BASE = "https://mengantar.example";
const DAY_MS = 24 * 60 * 60 * 1000;

const owner: AccessSession = {
  userId: "owner",
  role: "OWNER",
  warehouseId: null,
  allowedFeatures: [],
  isActive: true,
};

function pendingRow(resi: string) {
  return {
    resi,
    channel: "mengantar",
    warehouseId: "wh-kediri",
    receivedAt: null,
    warehouse: { name: "Kediri" },
    items: [{ productId: "p1", quantity: 1, product: { sku: "TNA", name: "TENNA" } }],
  };
}

function lookupDb(options?: {
  order?: Record<string, unknown> | null;
  onCreate?: (data: Record<string, unknown>) => void;
  createError?: unknown;
  pendingAfterRace?: ReturnType<typeof pendingRow> | null;
}): ReturnLookupDb {
  let pendingReads = 0;
  return {
    returnLog: { findUnique: async () => null },
    pendingReturn: {
      findUnique: async () => {
        pendingReads += 1;
        if (pendingReads === 1) return null;
        return options?.pendingAfterRace ?? null;
      },
      create: async (args: unknown) => {
        if (options?.createError) throw options.createError;
        const data = (args as { data: Record<string, unknown> }).data;
        options?.onCreate?.(data);
        return pendingRow(String(data.resi));
      },
    },
    outboundOrder: {
      findUnique: async () => (options?.order ?? null) as never,
    },
    inputMengantarOrder: { findFirst: async () => null },
    scalevMapping: {
      findMany: async () => [{ itemName: "TENNA GAIN Amplifier", qtyPerOrder: 1, product: { id: "p1" } }],
    },
    warehouse: { findMany: async () => [{ id: "wh-kediri", name: "Kediri" }] },
  };
}

function mengantarOrder(overrides: Record<string, unknown> = {}) {
  return {
    cnote_no: "3572062600305702",
    courier: "JNE",
    pod_code: "R10",
    status: "RTS",
    SHIPPER_NAME: "HAVANA STORE (KEDIRI)",
    GOODS_DESC: "TENNA GAIN Amplifier (1 Pcs)",
    lastStatusChange: new Date(Date.now() - 142 * DAY_MS).toISOString(),
    ...overrides,
  };
}

function fetchJson(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  }));
}

test("scan miss Mengantar membuat PendingReturn meski umur kirim lewat 140 hari", async () => {
  const created: Record<string, unknown>[] = [];
  const urls: URL[] = [];
  const result = await resolveReturnLookup({
    resiRaw: "'3572062600305702 ",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: lookupDb({ onCreate: (data) => created.push(data) }),
    fetchImpl: async (input) => {
      urls.push(new URL(String(input)));
      return fetchJson({ success: true, data: [mengantarOrder()] });
    },
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.source, "pending_return");
  assert.equal(result.body.resi, "3572062600305702");
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get("tracking_id"), "3572062600305702");
  assert.equal(urls[0].searchParams.has("dateRange"), false);
  assert.equal(created.length, 1);
  assert.equal(created[0].resi, "3572062600305702");
  const arrivedAt = created[0].arrivedAt as Date;
  assert.ok(arrivedAt instanceof Date);
  assert.ok(Date.now() - arrivedAt.getTime() > 30 * DAY_MS);
});

test("status Mengantar yang belum sampai gudang mengembalikan 409 tanpa PendingReturn", async () => {
  let created = 0;
  const result = await resolveReturnLookup({
    resiRaw: "3572032600702802",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: lookupDb({ onCreate: () => { created += 1; } }),
    fetchImpl: async () => fetchJson({
      success: true,
      data: [mengantarOrder({
        cnote_no: "3572032600702802",
        status: "active",
        pod_code: "CR1",
      })],
    }),
  });

  assert.equal(created, 0);
  assert.equal(result.status, 409);
  assert.match(String(result.body.error), /active/);
  assert.match(String(result.body.error), /CR1/);
  assert.match(String(result.body.error), /belum tercatat retur sampai gudang/);
});

test("gudang lain tidak melihat status Mengantar dan tidak memicu lookup", async () => {
  const bogor: AccessSession = { ...owner, role: "WAREHOUSE_STAFF", warehouseId: "wh-bogor" };
  let called = 0;
  const known = await resolveReturnLookup({
    resiRaw: "3572032600702802",
    access: bogor,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: lookupDb({
      order: {
        resi: "3572032600702802",
        channel: "mengantar",
        status: "SCANNED",
        warehouseId: "wh-kediri",
        scannedAt: null,
        warehouse: { name: "Kediri" },
        items: [],
      },
    }),
    fetchImpl: async () => {
      called += 1;
      return fetchJson({ data: [] });
    },
  });
  const probed = await resolveReturnLookup({
    resiRaw: "3572032600702802",
    access: bogor,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: lookupDb(),
    fetchImpl: async () => fetchJson({
      success: true,
      data: [mengantarOrder({ cnote_no: "3572032600702802", status: "active", pod_code: "CR1" })],
    }),
  });

  assert.equal(called, 0);
  assert.equal(known.status, 404);
  assert.equal(known.body.error, "Resi tidak ditemukan");
  assert.equal(probed.status, 404);
  assert.equal(JSON.stringify(probed.body).includes("active"), false);
  assert.equal(JSON.stringify(probed.body).includes("CR1"), false);
});

test("resi berhuruf yang tersimpan beda kapital tetap ketemu tanpa panggil Mengantar", async () => {
  let called = 0;
  const result = await resolveReturnLookup({
    resiRaw: "shopee123",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: {
      ...lookupDb(),
      outboundOrder: {
        findUnique: async () => null,
        findFirst: async () => ({
          resi: "Shopee123",
          channel: "shopee",
          status: "SCANNED",
          warehouseId: "wh-kediri",
          scannedAt: null,
          warehouse: { name: "Kediri" },
          items: [{ productId: "p1", quantity: 1, product: { sku: "TNA", name: "TENNA" } }],
        }),
      },
    },
    fetchImpl: async () => {
      called += 1;
      return fetchJson({ data: [] });
    },
  });

  assert.equal(called, 0);
  assert.equal(result.status, 200);
  assert.equal(result.body.source, "outbound");
  assert.equal(result.body.resi, "Shopee123");
  assert.equal(result.body.channel, "shopee");
});

test("resi Mengantar yang kosong di API tidak jatuh ke preview outbound", async () => {
  const result = await resolveReturnLookup({
    resiRaw: "3572082600154611",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: lookupDb({
      order: {
        resi: "3572082600154611",
        channel: "mengantar",
        status: "SCANNED",
        warehouseId: "wh-kediri",
        scannedAt: null,
        warehouse: { name: "Kediri" },
        items: [],
      },
    }),
    fetchImpl: async () => fetchJson({ success: true, data: [] }),
  });

  assert.equal(result.status, 409);
  assert.equal(result.body.source, undefined);
  assert.match(String(result.body.error), /tidak ditemukan di Mengantar/);
});

test("jejak InputMengantar tanpa outbound tetap 409 kalau API kosong", async () => {
  const db = lookupDb();
  db.inputMengantarOrder.findFirst = async () => ({ id: "imo-1" });
  const result = await resolveReturnLookup({
    resiRaw: "3572082600154611",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db,
    fetchImpl: async () => fetchJson({ success: true, data: [] }),
  });

  assert.equal(result.status, 409);
  assert.equal(result.body.source, undefined);
  assert.match(String(result.body.error), /tidak ditemukan di Mengantar/);
});

test("jejak InputMengantar beda kapital tetap 409 kalau API kosong", async () => {
  const db = lookupDb();
  db.inputMengantarOrder.findFirst = async (args) => {
    if (typeof args.where.resi === "string") return null;
    return { id: "imo-case" };
  };
  const result = await resolveReturnLookup({
    resiRaw: "spxid1",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db,
    fetchImpl: async () => fetchJson({ success: true, data: [] }),
  });

  assert.equal(result.status, 409);
  assert.equal(result.body.source, undefined);
  assert.match(String(result.body.error), /tidak ditemukan di Mengantar/);
});

test("resi Shopee tidak memanggil API Mengantar", async () => {
  let called = 0;
  const result = await resolveReturnLookup({
    resiRaw: "SHOPEE123",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: lookupDb({
      order: {
        resi: "SHOPEE123",
        channel: "shopee",
        status: "SCANNED",
        warehouseId: "wh-kediri",
        scannedAt: new Date("2026-11-01T00:00:00.000Z"),
        warehouse: { name: "Kediri" },
        items: [{ productId: "p1", quantity: 1, product: { sku: "TNA", name: "TENNA" } }],
      },
    }),
    fetchImpl: async () => {
      called += 1;
      return fetchJson({ data: [] });
    },
  });

  assert.equal(called, 0);
  assert.equal(result.status, 200);
  assert.equal(result.body.source, "outbound");
  assert.equal(result.body.channel, "shopee");
});

test("error dan timeout Mengantar tidak membocorkan api key", async () => {
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args);
  };
  try {
    const timeout = await resolveReturnLookup({
      resiRaw: "3572082600154611",
      access: owner,
      env: { apiKey: SECRET, baseUrl: BASE },
      timeoutMs: 20,
      db: lookupDb(),
      fetchImpl: (_input, init) => new Promise((_resolve, reject) => {
        const fail = () => {
          const error = new Error(`connect failed ${BASE}/api/public/${SECRET}/order?tracking_id=3572082600154611`);
          error.name = "AbortError";
          reject(error);
        };
        if (init?.signal?.aborted) fail();
        else init?.signal?.addEventListener("abort", fail);
      }),
    });
    const down = await resolveReturnLookup({
      resiRaw: "3572082600154611",
      access: owner,
      env: { apiKey: SECRET, baseUrl: BASE },
      db: lookupDb(),
      fetchImpl: async () => new Response(`upstream ${SECRET}`, { status: 503 }),
    });

    assert.equal(timeout.status, 504);
    assert.equal(down.status, 502);
    assert.equal(timeout.body.error, "Mengantar tidak bisa dihubungi, coba lagi.");
    assert.equal(down.body.error, "Mengantar tidak bisa dihubungi, coba lagi.");
    const leaked = JSON.stringify({ timeout, down, logs });
    assert.equal(leaked.includes(SECRET), false);
    assert.equal(leaked.includes(BASE), false);
    assert.equal(leaked.includes("/api/public/"), false);
    assert.match(leaked, /mengantar fetch gagal timeout/);
    assert.match(leaked, /mengantar fetch gagal status=503/);
  } finally {
    console.error = original;
  }
});

test("resi Mengantar yang sudah dikenal membalas 409 tanpa URL atau API key", async () => {
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args);
  };
  try {
    const result = await resolveReturnLookup({
      resiRaw: "3572082600154611",
      access: owner,
      env: { apiKey: SECRET, baseUrl: BASE },
      db: lookupDb({
        order: {
          resi: "3572082600154611",
          channel: "mengantar",
          status: "SCANNED",
          warehouseId: "wh-kediri",
          scannedAt: null,
          warehouse: { name: "Kediri" },
          items: [],
        },
      }),
      fetchImpl: async () => new Response(`${BASE}/api/public/${SECRET}/order`, { status: 503 }),
    });

    assert.equal(result.status, 409);
    assert.equal(result.body.error, "Mengantar tidak bisa dihubungi, coba lagi.");
    assert.equal(result.body.source, undefined);
    const leaked = JSON.stringify({ result, logs });
    assert.equal(leaked.includes(SECRET), false);
    assert.equal(leaked.includes(BASE), false);
    assert.equal(leaked.includes("/api/public/"), false);
  } finally {
    console.error = original;
  }
});

test("bentrok resi unik memakai PendingReturn yang sudah ada", async () => {
  const result = await resolveReturnLookup({
    resiRaw: "3572062600305702",
    access: owner,
    env: { apiKey: SECRET, baseUrl: BASE },
    db: lookupDb({
      createError: new Prisma.PrismaClientKnownRequestError("Unique", {
        code: "P2002",
        clientVersion: "test",
      }),
      pendingAfterRace: pendingRow("3572062600305702"),
    }),
    fetchImpl: async () => fetchJson({ success: true, data: [mengantarOrder()] }),
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.source, "pending_return");
});
