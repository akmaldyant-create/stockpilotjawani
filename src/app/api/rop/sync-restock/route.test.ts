import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { canManageReorder, canViewCost } from "@/lib/roles";

test("route /api/rop/sync-restock memeriksa login, izin reorder.manage, dan masking biaya", () => {
  const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
  assert.match(route, /export const dynamic\s*=\s*"force-dynamic"/);
  assert.match(route, /getAccess\s*\(/);
  assert.match(route, /canManageReorder\s*\(/);
  assert.match(route, /canViewCost\s*\(/);
});

test("otorisasi fitur POST /api/rop/sync-restock hanya untuk pengguna berfitur dashboard", () => {
  assert.equal(canAccessPath(effectiveFeatures("OWNER", []), "/api/rop/sync-restock", "POST"), true);
  assert.equal(canAccessPath(effectiveFeatures("OPS_ADMIN", []), "/api/rop/sync-restock", "POST"), true);
  assert.equal(canAccessPath(effectiveFeatures("WAREHOUSE_STAFF", []), "/api/rop/sync-restock", "POST"), false);
  assert.equal(canAccessPath(effectiveFeatures("STOCK_VIEWER", ["dashboard"]), "/api/rop/sync-restock", "POST"), false);
  assert.equal(canManageReorder("OWNER"), true);
  assert.equal(canManageReorder("OPS_ADMIN"), false);
  assert.equal(canViewCost("OWNER"), true);
  assert.equal(canViewCost("WAREHOUSE_STAFF"), false);
});
