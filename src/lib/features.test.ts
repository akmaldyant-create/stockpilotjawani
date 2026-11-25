import assert from "node:assert/strict";
import test from "node:test";
import { canAccessPath } from "./features";

test("fitur mapping boleh POST tarik closing Scalev", () => {
  assert.equal(canAccessPath(["mapping"], "/api/scalev/sync", "POST"), true);
});

test("fitur mapping boleh GET endpoint baca terpaginasinya", () => {
  assert.equal(canAccessPath(["mapping"], "/api/mapping", "GET"), true);
  assert.equal(canAccessPath(["mapping"], "/api/mapping", "POST"), false);
});

test("fitur mapping tidak membuka pengaturan toko Scalev", () => {
  assert.equal(canAccessPath(["mapping"], "/api/scalev-stores", "POST"), false);
  assert.equal(canAccessPath(["mapping"], "/api/scalev-stores/sync", "POST"), false);
});

test("tanpa fitur mapping, POST sync Scalev ditolak", () => {
  assert.equal(canAccessPath(["sales"], "/api/scalev/sync", "POST"), false);
  assert.equal(canAccessPath(["dashboard"], "/api/scalev/sync", "POST"), false);
});

test("progres sync RTS boleh dibaca pemakai scan dan import", () => {
  assert.equal(canAccessPath(["packing-scan"], "/api/sync-jobs", "GET"), true);
  assert.equal(canAccessPath(["packing-scan"], "/api/sync-jobs/job-1", "GET"), true);
  assert.equal(canAccessPath(["packing-scan"], "/api/sync-jobs", "POST"), false);
  assert.equal(canAccessPath(["import"], "/api/sync-jobs", "GET"), true);
  assert.equal(canAccessPath(["import"], "/api/mengantar/returns/sync", "POST"), true);
  assert.equal(canAccessPath(["packing-scan"], "/api/mengantar/returns/sync", "POST"), false);
});

test("progres job S3 boleh dibaca halaman yang memicunya, bukan penonton stok", () => {
  assert.equal(canAccessPath(["input-mengantar"], "/api/sync-jobs", "GET"), true);
  assert.equal(canAccessPath(["input-mengantar"], "/api/sync-jobs/job-1", "GET"), true);
  assert.equal(canAccessPath(["mapping"], "/api/sync-jobs", "GET"), true);
  assert.equal(canAccessPath(["sales"], "/api/sync-jobs", "GET"), true);
  assert.equal(canAccessPath(["sales"], "/api/scalev/sync", "POST"), false);
  assert.equal(canAccessPath(["inventory"], "/api/sync-jobs", "GET"), false);
});
