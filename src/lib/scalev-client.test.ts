import assert from "node:assert/strict";
import test from "node:test";

process.env.SCALEV_API_KEY = "test-only";

test("perubahan status Scalev memakai endpoint bulk dengan status shipped", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;

  try {
    globalThis.fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return Response.json({
        data: [
          { id: "0198a111-1111-7111-8111-111111111111", status: "shipped" },
          { id: "0198a222-2222-7222-8222-222222222222", status: "in_process" },
        ],
        is_paginated: false,
      });
    };

    const { changeScalevOrdersToShipped } = await import("./scalev-client");
    const changed = await changeScalevOrdersToShipped([
      "0198a111-1111-7111-8111-111111111111",
      "0198a222-2222-7222-8222-222222222222",
    ]);

    assert.equal(capturedUrl, "https://api.scalev.com/v3/orders/change-status");
    assert.equal(capturedInit?.method, "POST");
    assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
      ids: [
        "0198a111-1111-7111-8111-111111111111",
        "0198a222-2222-7222-8222-222222222222",
      ],
      status: "shipped",
      by: "StockPilot Input Mengantar",
    });
    assert.deepEqual([...changed], ["0198a111-1111-7111-8111-111111111111"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("listInProcessForInput memakai batas timeout 25 detik per halaman", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      const err = new Error("The operation timed out");
      err.name = "TimeoutError";
      throw err;
    };
    const { listInProcessForInput } = await import("./scalev-client");
    await assert.rejects(
      () => listInProcessForInput(),
      /Scalev API \/orders timeout setelah 25000ms/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
