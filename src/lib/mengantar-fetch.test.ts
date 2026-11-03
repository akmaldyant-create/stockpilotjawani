import assert from "node:assert/strict";
import test from "node:test";
import {
  clampMengantarPageSize,
  fetchAllMengantarPages,
  MENGANTAR_DEFAULT_PAGE_SIZE,
  MENGANTAR_MAX_PAGE_SIZE,
} from "./mengantar-fetch";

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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    sizes.push(url.searchParams.get("size") ?? "");
    return new Response(JSON.stringify({ success: true, data: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const result = await fetchAllMengantarPages({
      baseUrl: "https://mengantar.example",
      apiKey: "test-key",
      category: "rts",
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: new Date("2026-01-02T00:00:00.000Z"),
      size: 500,
    });
    assert.equal(result.fetchComplete, true);
    assert.deepEqual(sizes, [String(MENGANTAR_MAX_PAGE_SIZE)]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchAllMengantarPages surfaces Mengantar 400 size validation as fatal", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        success: false,
        message: ":size must not exceed 100; use cursor to fetch the next page",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    )) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        fetchAllMengantarPages({
          baseUrl: "https://mengantar.example",
          apiKey: "test-key",
          category: "rts",
          startDate: new Date("2026-01-01T00:00:00.000Z"),
          endDate: new Date("2026-01-02T00:00:00.000Z"),
          size: 50,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Mengantar API 400/);
        assert.match(err.message, /size must not exceed 100/);
        assert.equal((err as { fatal?: boolean }).fatal, true);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
