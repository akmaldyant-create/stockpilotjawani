import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { canViewCost } from "@/lib/roles";

test("route /api/inventory-health memakai force-dynamic dan memeriksa sesi, cost.view, serta canAccessPath", () => {
  const src = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
  assert.match(src, /export const dynamic\s*=\s*"force-dynamic"/);
  assert.doesNotMatch(src, /export const revalidate\s*=/);
  assert.match(src, /getAccess\s*\(/);
  assert.match(src, /canViewCost\s*\(/);
  assert.match(src, /canAccessPath\s*\(/);
});

test("otorisasi /api/inventory-health mengizinkan peran berizin dashboard + cost.view dan menolak lainnya", () => {
  for (const role of ["OWNER", "OPS_ADMIN", "FINANCE", "HEAD_ADVERTISER"] as const) {
    assert.equal(canViewCost(role), true);
    assert.equal(canAccessPath(effectiveFeatures(role, []), "/api/inventory-health", "GET"), true);
    assert.equal(canAccessPath(effectiveFeatures(role, []), "/kesehatan-stok", "GET"), true);
  }
  for (const role of ["WAREHOUSE_STAFF", "STOCK_VIEWER", "PACKER", "INPUT_STAFF"] as const) {
    assert.equal(canViewCost(role), false);
    assert.equal(canAccessPath(effectiveFeatures(role, []), "/api/inventory-health", "GET"), false);
  }
});
