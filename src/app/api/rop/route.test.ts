import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canAccessPath, effectiveFeatures } from "@/lib/features";

test("route /api/rop bersifat force-dynamic tanpa ISR revalidate dan memeriksa akses", () => {
  const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
  assert.match(route, /export const dynamic\s*=\s*"force-dynamic"/);
  assert.doesNotMatch(route, /export const revalidate\s*=/);
  assert.match(route, /getAccess\s*\(/);
  assert.match(route, /canAccessPath\s*\(/);
});

test("otorisasi fitur /api/rop menolak STOCK_VIEWER dan staff gudang, mengizinkan OWNER dan FINANCE", () => {
  assert.equal(canAccessPath(effectiveFeatures("OWNER", []), "/api/rop", "GET"), true);
  assert.equal(canAccessPath(effectiveFeatures("FINANCE", []), "/api/rop", "GET"), true);
  assert.equal(canAccessPath(effectiveFeatures("WAREHOUSE_STAFF", []), "/api/rop", "GET"), false);
  assert.equal(canAccessPath(effectiveFeatures("STOCK_VIEWER", ["dashboard"]), "/api/rop", "GET"), false);
});
