import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET } from "../app/api/products/route";

function reportingRequest(token?: string, view = "ads-reporting-costs") {
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  return new NextRequest(`https://stockpilot.test/api/products?view=${view}`, {
    method: "GET",
    headers,
  });
}

test("endpoint reporting menolak request tanpa bearer token", async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  try {
    const response = await GET(reportingRequest());
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
  } finally {
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});

test("bearer token read-only tidak bisa membuka view produk biasa", async () => {
  const previousToken = process.env.STOCKPILOT_READONLY_TOKEN;
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";
  try {
    const response = await GET(reportingRequest("readonly-test", "regular-products"));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "Token read-only hanya dapat mengakses katalog SKU atau biaya reporting iklan",
    });
  } finally {
    if (previousToken === undefined) delete process.env.STOCKPILOT_READONLY_TOKEN;
    else process.env.STOCKPILOT_READONLY_TOKEN = previousToken;
  }
});
