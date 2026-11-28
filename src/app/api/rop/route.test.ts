import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { canViewCost } from "@/lib/roles";

test("route /api/rop bersifat force-dynamic tanpa ISR revalidate dan memeriksa akses", () => {
  const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
  assert.match(route, /export const dynamic\s*=\s*"force-dynamic"/);
  assert.doesNotMatch(route, /export const revalidate\s*=/);
  assert.match(route, /getAccess\s*\(/);
  assert.match(route, /canAccessPath\s*\(/);
  assert.match(route, /canViewCost\s*\(/);
});

test("otorisasi fitur /api/rop menolak STOCK_VIEWER dan staff gudang, mengizinkan OWNER dan FINANCE", () => {
  assert.equal(canAccessPath(effectiveFeatures("OWNER", []), "/api/rop", "GET"), true);
  assert.equal(canAccessPath(effectiveFeatures("FINANCE", []), "/api/rop", "GET"), true);
  assert.equal(canAccessPath(effectiveFeatures("WAREHOUSE_STAFF", []), "/api/rop", "GET"), false);
  assert.equal(canAccessPath(effectiveFeatures("STOCK_VIEWER", ["dashboard"]), "/api/rop", "GET"), false);
});

test("canViewCost di /api/rop menolak role non-cost (termasuk PACKER dan INPUT_STAFF)", () => {
  for (const role of ["OWNER", "OPS_ADMIN", "FINANCE", "HEAD_ADVERTISER"]) {
    assert.equal(canViewCost(role), true);
  }
  for (const role of ["STOCK_VIEWER", "WAREHOUSE_STAFF", "PACKER", "INPUT_STAFF"]) {
    assert.equal(canViewCost(role), false);
  }
});
