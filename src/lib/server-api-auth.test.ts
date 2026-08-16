import assert from "node:assert/strict";
import test from "node:test";
import { isCronBearerRequest, isStockpilotReadOnlyRequest } from "./server-api-auth";

function request(pathname: string, method: string, token?: string) {
  return {
    method,
    url: `https://stockpilot.example${pathname}`,
    nextUrl: { pathname },
    headers: new Headers(token ? { authorization: `Bearer ${token}` } : undefined),
  };
}

test("token StockPilot read-only hanya membuka GET /api/products untuk view yang diperiksa route", () => {
  process.env.STOCKPILOT_READONLY_TOKEN = "readonly-test";

  assert.equal(isStockpilotReadOnlyRequest(request("/api/products", "GET", "readonly-test")), true);
  assert.equal(isStockpilotReadOnlyRequest(request("/api/products", "POST", "readonly-test")), false);
  assert.equal(isStockpilotReadOnlyRequest(request("/api/products/abc", "GET", "readonly-test")), false);
  assert.equal(isStockpilotReadOnlyRequest(request("/api/products", "GET", "wrong")), false);
});

test("CRON_SECRET hanya membuka endpoint GET cron yang dikenal", () => {
  process.env.CRON_SECRET = "cron-test";

  assert.equal(isCronBearerRequest(request("/api/scalev/sync", "GET", "cron-test")), true);
  assert.equal(isCronBearerRequest(request("/api/scalev/sync", "POST", "cron-test")), false);
  assert.equal(isCronBearerRequest(request("/api/products", "GET", "cron-test")), false);
  assert.equal(isCronBearerRequest(request("/api/users", "DELETE", "cron-test")), false);
});

test("token yang belum dikonfigurasi selalu gagal tertutup", () => {
  delete process.env.STOCKPILOT_READONLY_TOKEN;
  delete process.env.CRON_SECRET;

  assert.equal(isStockpilotReadOnlyRequest(request("/api/products", "GET")), false);
  assert.equal(isCronBearerRequest(request("/api/scalev/sync", "GET")), false);
});
