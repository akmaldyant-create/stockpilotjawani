import assert from "node:assert/strict";

process.env.SCALEV_API_KEY = "test-only";

type MockOrder = {
  id: number;
  order_id: string;
  status: string;
  confirmed_time: string;
  final_variants: Record<string, number>;
  store: { id: number; name: string };
};

function makeOrders(count: number): MockOrder[] {
  const start = Date.parse("2026-08-02T17:00:00.000Z");
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    order_id: `ORDER-${index + 1}`,
    status: "confirmed",
    confirmed_time: new Date(start + index * 30 * 60 * 1000).toISOString(),
    final_variants: { "Produk Test": 1 },
    store: { id: 1, name: "Test Store" },
  }));
}

function jsonPage(data: MockOrder[], hasNext: boolean, nextCursor: string | null): Response {
  return Response.json({
    data,
    is_paginated: true,
    has_next: hasNext,
    has_previous: false,
    next_cursor: nextCursor,
    previous_cursor: null,
    page_size: 25,
  });
}

function ordersInside(url: URL, source: MockOrder[]): MockOrder[] {
  const since = Date.parse(url.searchParams.get("confirmed_time_since") ?? "1970-01-01T00:00:00.000Z");
  const until = Date.parse(url.searchParams.get("confirmed_time_until") ?? "2999-01-01T00:00:00.000Z");
  return source.filter((order) => {
    const confirmed = Date.parse(order.confirmed_time);
    return confirmed >= since && confirmed <= until;
  });
}

async function main() {
  const originalFetch = globalThis.fetch;
  const { listOrdersWithMeta } = await import("../src/lib/scalev-client");
  const range = {
    confirmed_time_since: "2026-08-02T17:00:00.000Z",
    confirmed_time_until: "2026-08-03T16:59:59.999Z",
  };

  try {
    const healthyOrders = makeOrders(30);
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      const cursor = url.searchParams.get("next_cursor");
      return cursor
        ? jsonPage(healthyOrders.slice(25), false, null)
        : jsonPage(healthyOrders.slice(0, 25), true, "cursor-25");
    };
    const healthy = await listOrdersWithMeta(range);
    assert.equal(healthy.strategy, "cursor");
    assert.equal(healthy.orders.length, 30);
    assert.equal(healthy.apiRequests, 2);

    const fallbackOrders = makeOrders(40);
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/orders/statistics")) {
        return Response.json({ results: [{ day: "2026-08-03", count: fallbackOrders.length }] });
      }
      const hasTimeFilter = url.searchParams.has("confirmed_time_since");
      if (hasTimeFilter && url.searchParams.has("next_cursor")) {
        return Response.json({ error: "cursor timeout" }, { status: 524 });
      }
      if (hasTimeFilter) {
        const matching = ordersInside(url, fallbackOrders);
        return jsonPage(matching.slice(0, 25), matching.length > 25, matching.length > 25 ? "broken" : null);
      }
      const cursor = url.searchParams.get("next_cursor");
      return cursor
        ? jsonPage(fallbackOrders.slice(25), false, null)
        : jsonPage(fallbackOrders.slice(0, 25), true, "fallback-cursor-25");
    };
    const fallback = await listOrdersWithMeta(range);
    assert.equal(fallback.strategy, "verified_unfiltered_cursor_fallback");
    assert.equal(fallback.orders.length, 40);
    assert.equal(new Set(fallback.orders.map((order) => order.id)).size, 40);
    assert.equal(fallback.fallbackPages, 2);
    assert.equal(fallback.retries, 0);

    console.log("PASS: cursor normal dan fallback terverifikasi sama-sama lengkap tanpa duplikasi");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
