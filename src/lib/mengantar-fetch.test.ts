import assert from "node:assert/strict";
import test from "node:test";
import {
  clampMengantarPageSize,
  fetchAllMengantarPages,
  MENGANTAR_DEFAULT_PAGE_SIZE,
  MENGANTAR_MAX_PAGE_SIZE,
} from "./mengantar-fetch";

const LIMIT_MESSAGE =
  "page x size must not exceed 1500 without courier; send courier or use cursor to go further back";

const baseOpts = {
  baseUrl: "https://mengantar.example",
  apiKey: "test-key",
  category: "rts",
  startDate: new Date("2026-10-01T00:00:00.000Z"),
  endDate: new Date("2026-10-31T00:00:00.000Z"),
};

let fetchLock: Promise<void> = Promise.resolve();

function withMockedFetch(
  impl: (url: URL) => Response | Promise<Response>,
  run: () => Promise<void>,
): Promise<void> {
  const job = fetchLock.then(async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => impl(new URL(String(input)))) as typeof fetch;
    try {
      await run();
    } finally {
      globalThis.fetch = original;
    }
  });
  fetchLock = job.then(() => undefined, () => undefined);
  return job;
}

function limitOrNull(url: URL): Response | null {
  const page = Number(url.searchParams.get("page") ?? "0");
  const size = Number(url.searchParams.get("size") ?? "0");
  if (page > 0 && page * size > 1500) {
    return new Response(JSON.stringify({ success: false, message: LIMIT_MESSAGE }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }
  return null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("clampMengantarPageSize respects Mengantar max of 100", () => {
  assert.equal(clampMengantarPageSize(undefined), MENGANTAR_DEFAULT_PAGE_SIZE);
  assert.equal(clampMengantarPageSize(Number.NaN), MENGANTAR_DEFAULT_PAGE_SIZE);
  assert.equal(clampMengantarPageSize(0), 1);
  assert.equal(clampMengantarPageSize(-5), 1);
  assert.equal(clampMengantarPageSize(50), 50);
  assert.equal(clampMengantarPageSize(100), MENGANTAR_MAX_PAGE_SIZE);
  assert.equal(clampMengantarPageSize(500), MENGANTAR_MAX_PAGE_SIZE);
  assert.equal(clampMengantarPageSize(100.9), MENGANTAR_MAX_PAGE_SIZE);
});

test("fetchAllMengantarPages never sends size above API max", async () => {
  const sizes: string[] = [];
  await withMockedFetch((url) => {
    sizes.push(url.searchParams.get("size") ?? "");
    return jsonResponse({ success: true, data: [] });
  }, async () => {
    const result = await fetchAllMengantarPages({ ...baseOpts, size: 500 });
    assert.equal(result.fetchComplete, true);
    assert.equal(result.stats.stoppedBy, "empty");
    assert.deepEqual(sizes, [String(MENGANTAR_MAX_PAGE_SIZE)]);
  });
});

test("fetchAllMengantarPages surfaces Mengantar 400 size validation as fatal", async () => {
  await withMockedFetch(
    () => jsonResponse({ success: false, message: ":size must not exceed 100; use cursor to fetch the next page" }, 400),
    async () => {
      await assert.rejects(
        () => fetchAllMengantarPages({ ...baseOpts, size: 50 }),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /Mengantar API 400/);
          assert.match(err.message, /size must not exceed 100/);
          assert.equal((err as { fatal?: boolean }).fatal, true);
          return true;
        },
      );
    },
  );
});

test("cursor pagination stops when nextCursor is empty and stays under the 1500 limit", async () => {
  const pageSize = 100;
  const pageCount = 20;
  const pages: { _id: string }[][] = Array.from({ length: pageCount }, (_, page) =>
    Array.from({ length: pageSize }, (_, i) => ({ _id: `p${page}-${i}` })),
  );
  pages[1][0] = { _id: pages[0][pageSize - 1]._id };
  const urls: URL[] = [];

  await withMockedFetch((url) => {
    urls.push(url);
    const blocked = limitOrNull(url);
    if (blocked) return blocked;
    const cursor = url.searchParams.get("cursor");
    const index = cursor == null ? 0 : Number(cursor);
    const data = pages[index] ?? [];
    const nextCursor = index + 1 < pages.length ? String(index + 1) : "";
    return jsonResponse({ success: true, data, nextCursor });
  }, async () => {
    const result = await fetchAllMengantarPages<{ _id: string }>({ ...baseOpts, size: pageSize });
    assert.equal(result.fetchComplete, true);
    assert.equal(result.stats.stoppedBy, "empty");
    assert.equal(result.stats.strategy, "cursor");
    assert.equal(result.stats.pages, pageCount);
    assert.equal(result.stats.fetchedRows, pageCount * pageSize);
    assert.equal(result.orders.length, pageCount * pageSize - 1);
    assert.equal(urls.length, pageCount);
    assert.equal(urls[0].searchParams.get("page"), "1");
    assert.equal(urls[0].searchParams.get("cursor"), null);
    for (const url of urls.slice(1)) {
      assert.equal(url.searchParams.get("page"), null);
      assert.ok(url.searchParams.get("cursor"));
      assert.equal(url.searchParams.has("dateRange"), true);
    }
    for (const url of urls) {
      assert.equal(url.searchParams.get("size"), "100");
      const page = url.searchParams.get("page");
      if (page != null) assert.ok(Number(page) * 100 <= 1500);
    }
  });
});

test("cursor loop stops when nextCursor repeats", async () => {
  let calls = 0;
  const originalError = console.error;
  console.error = () => {};
  try {
    await withMockedFetch(() => {
      calls += 1;
      return jsonResponse({ success: true, data: [{ _id: `id-${calls}` }], nextCursor: "same" });
    }, async () => {
      const result = await fetchAllMengantarPages<{ _id: string }>({ ...baseOpts, size: 100 });
      assert.equal(result.fetchComplete, false);
      assert.equal(result.stats.stoppedBy, "error");
      assert.ok(calls <= 3);
      assert.equal(result.orders.length, calls);
    });
  } finally {
    console.error = originalError;
  }
});

test("400 after the first page keeps fetched rows and stays incomplete", async () => {
  let calls = 0;
  const originalError = console.error;
  console.error = () => {};
  try {
    await withMockedFetch((url) => {
      calls += 1;
      if (url.searchParams.get("cursor")) {
        return jsonResponse({ success: false, message: LIMIT_MESSAGE }, 400);
      }
      return jsonResponse({
        success: true,
        data: [{ _id: "kept" }, { _id: "kept-2" }],
        nextCursor: "next",
      });
    }, async () => {
      const result = await fetchAllMengantarPages<{ _id: string }>({ ...baseOpts, size: 100 });
      assert.equal(calls, 2);
      assert.equal(result.fetchComplete, false);
      assert.equal(result.stats.stoppedBy, "error");
      assert.equal(result.stats.strategy, "cursor");
      assert.deepEqual(result.orders.map((order) => order._id), ["kept", "kept-2"]);
    });
  } finally {
    console.error = originalError;
  }
});

test("auth failure after the first page stays fatal", async () => {
  await withMockedFetch((url) => {
    if (url.searchParams.get("cursor")) return new Response("unauthorized", { status: 401 });
    return jsonResponse({ success: true, data: [{ _id: "a" }], nextCursor: "c" });
  }, async () => {
    await assert.rejects(
      () => fetchAllMengantarPages<{ _id: string }>({ ...baseOpts, size: 100 }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Mengantar API 401/);
        assert.equal((err as { fatal?: boolean }).fatal, true);
        return true;
      },
    );
  });
});

test("tanpa startDate dan endDate tidak mengirim dateRange dan mengikuti cursor sampai habis", async () => {
  const urls: URL[] = [];
  await withMockedFetch((url) => {
    urls.push(url);
    const cursor = url.searchParams.get("cursor");
    if (cursor == null) {
      return jsonResponse({ success: true, data: [{ _id: "a" }, { _id: "b" }], nextCursor: "next" });
    }
    return jsonResponse({ success: true, data: [{ _id: "c" }], nextCursor: "" });
  }, async () => {
    const result = await fetchAllMengantarPages<{ _id: string }>({
      baseUrl: baseOpts.baseUrl,
      apiKey: baseOpts.apiKey,
      category: "rts",
      size: 100,
    });
    assert.equal(result.fetchComplete, true);
    assert.equal(result.stats.stoppedBy, "empty");
    assert.equal(result.stats.strategy, "cursor");
    assert.equal(result.stats.pages, 2);
    assert.deepEqual(result.orders.map((order) => order._id), ["a", "b", "c"]);
    assert.equal(urls.length, 2);
    assert.equal(urls[1].searchParams.get("cursor"), "next");
    for (const url of urls) {
      assert.equal(url.searchParams.has("dateRange"), false);
      assert.equal(url.searchParams.get("category"), "rts");
      assert.equal(url.searchParams.get("size"), "100");
    }
  });
});

test("nextCursor hilang tanpa rentang tanggal jatuh ke pecahan 180 hari", async () => {
  const urls: URL[] = [];
  const fullPage = Array.from({ length: 100 }, (_, index) => ({ _id: `seed-${index}` }));
  await withMockedFetch((url) => {
    urls.push(url);
    if (!url.searchParams.has("dateRange")) {
      return jsonResponse({ success: true, data: fullPage });
    }
    return jsonResponse({ success: true, data: [{ _id: "tail" }] });
  }, async () => {
    const result = await fetchAllMengantarPages<{ _id: string }>({
      baseUrl: baseOpts.baseUrl,
      apiKey: baseOpts.apiKey,
      category: "rts",
      size: 100,
    });
    assert.equal(result.fetchComplete, true);
    assert.equal(result.stats.stoppedBy, "empty");
    assert.equal(result.stats.strategy, "window");
    assert.equal(urls[0].searchParams.has("dateRange"), false);
    const ranged = urls.filter((url) => url.searchParams.has("dateRange"));
    assert.ok(ranged.length >= 1);
    const range = JSON.parse(ranged[0].searchParams.get("dateRange") ?? "{}") as {
      startDate: string;
      endDate: string;
    };
    const span = Date.parse(range.endDate) - Date.parse(range.startDate);
    assert.equal(span, 180 * 24 * 60 * 60 * 1000);
    assert.ok(Math.abs(Date.parse(range.endDate) - Date.now()) < 5_000);
    assert.equal(result.orders.some((order) => order._id === "tail"), true);
  });
});

test("without nextCursor, date windows stay under 15 pages and dedupe by _id", async () => {
  const start = baseOpts.startDate;
  const end = baseOpts.endDate;
  const total = 1600;
  const span = end.getTime() - start.getTime();
  const orders = Array.from({ length: total }, (_, i) => ({
    _id: `ord-${i}`,
    createdAt: new Date(start.getTime() + Math.floor(((i + 1) * span) / (total + 1))).toISOString(),
  }));
  const urls: URL[] = [];
  let sawLimit = false;

  await withMockedFetch((url) => {
    urls.push(url);
    const blocked = limitOrNull(url);
    if (blocked) {
      sawLimit = true;
      return blocked;
    }
    const page = Number(url.searchParams.get("page") ?? "1");
    const size = Number(url.searchParams.get("size") ?? "100");
    const range = JSON.parse(url.searchParams.get("dateRange") ?? "{}") as { startDate: string; endDate: string };
    const rangeStart = Date.parse(range.startDate);
    const rangeEnd = Date.parse(range.endDate);
    const filtered = orders
      .filter((order) => {
        const created = Date.parse(order.createdAt);
        return created >= rangeStart && created <= rangeEnd;
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return jsonResponse({ success: true, data: filtered.slice((page - 1) * size, page * size) });
  }, async () => {
    const result = await fetchAllMengantarPages<{ _id: string }>({ ...baseOpts, size: 500 });
    assert.equal(sawLimit, false);
    assert.equal(result.fetchComplete, true);
    assert.equal(result.stats.strategy, "window");
    assert.equal(result.stats.stoppedBy, "empty");
    assert.equal(result.orders.length, total);
    assert.equal(new Set(result.orders.map((order) => order._id)).size, total);
    assert.ok(new Set(urls.map((url) => url.searchParams.get("dateRange"))).size > 1);
    for (const url of urls) {
      assert.equal(url.searchParams.get("cursor"), null);
      const page = Number(url.searchParams.get("page") ?? "0");
      const size = Number(url.searchParams.get("size"));
      assert.equal(size, 100);
      assert.ok(page >= 1 && page <= 14);
      assert.ok(page * size <= 1500);
    }
  });
});
