import assert from "node:assert/strict";
import test from "node:test";
import {
  isBosbotRolesRequest,
  isCronBearerRequest,
  isJdmProductProvisioningRequest,
  isStockpilotReadOnlyRequest,
} from "./server-api-auth";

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

test("token write JDM hanya membuka POST dan DELETE endpoint provisioning khusus", () => {
  process.env.STOCKPILOT_JDM_WRITE_TOKEN = "jdm-write-test";
  const path = "/api/integrations/jdm/product-provisioning";

  assert.equal(isJdmProductProvisioningRequest(request(path, "POST", "jdm-write-test")), true);
  assert.equal(isJdmProductProvisioningRequest(request(path, "DELETE", "jdm-write-test")), true);
  assert.equal(isJdmProductProvisioningRequest(request(path, "GET", "jdm-write-test")), false);
  assert.equal(isJdmProductProvisioningRequest(request("/api/products", "POST", "jdm-write-test")), false);
  assert.equal(isJdmProductProvisioningRequest(request(path, "POST", "wrong")), false);
});

test("katalog peran Bosbot hanya melewati path /api/bosbot/roles", () => {
  assert.equal(isBosbotRolesRequest(request("/api/bosbot/roles", "GET")), true);
  assert.equal(isBosbotRolesRequest(request("/api/bosbot/roles", "POST")), true);
  assert.equal(isBosbotRolesRequest(request("/api/bosbot/roles", "DELETE")), true);
  assert.equal(isBosbotRolesRequest(request("/api/bosbot/roles/extra", "GET")), false);
  assert.equal(isBosbotRolesRequest(request("/api/roles", "GET")), false);
});

test("token yang belum dikonfigurasi selalu gagal tertutup", () => {
  delete process.env.STOCKPILOT_READONLY_TOKEN;
  delete process.env.CRON_SECRET;
  delete process.env.STOCKPILOT_JDM_WRITE_TOKEN;

  assert.equal(isStockpilotReadOnlyRequest(request("/api/products", "GET")), false);
  assert.equal(isCronBearerRequest(request("/api/scalev/sync", "GET")), false);
  assert.equal(
    isJdmProductProvisioningRequest(request("/api/integrations/jdm/product-provisioning", "POST")),
    false,
  );
});
