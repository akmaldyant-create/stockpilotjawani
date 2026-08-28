import assert from "node:assert/strict";
import test from "node:test";
import { canAccessPath } from "./features.ts";

test("fitur mapping boleh POST tarik closing Scalev", () => {
  assert.equal(canAccessPath(["mapping"], "/api/scalev/sync", "POST"), true);
});

test("fitur mapping tidak membuka pengaturan toko Scalev", () => {
  assert.equal(canAccessPath(["mapping"], "/api/scalev-stores", "POST"), false);
  assert.equal(canAccessPath(["mapping"], "/api/scalev-stores/sync", "POST"), false);
});

test("tanpa fitur mapping, POST sync Scalev ditolak", () => {
  assert.equal(canAccessPath(["sales"], "/api/scalev/sync", "POST"), false);
  assert.equal(canAccessPath(["dashboard"], "/api/scalev/sync", "POST"), false);
});
