import assert from "node:assert/strict";
import test from "node:test";
import { toSyncJobDto } from "./dto";
import type { SyncJobRecord } from "./types";

const NOW = new Date("2026-11-25T12:00:00.000Z");

function job(result: Record<string, unknown>): SyncJobRecord {
  return {
    id: "job-1",
    kind: "RTS_SYNC",
    status: "SUCCEEDED",
    trigger: "MANUAL",
    triggeredById: "user-1",
    progress: { ...result },
    result,
    error: null,
    startedAt: NOW,
    finishedAt: NOW,
    heartbeatAt: NOW,
  };
}

const scopes = {
  dryRun: true,
  toCreateResis: ["RESI-A", "RESI-B"],
  toCreateResiScopes: [
    { resi: "RESI-A", warehouseId: "wh-a" },
    { resi: "RESI-B", warehouseId: "wh-b" },
  ],
  wouldDeleteResis: ["RESI-C"],
  wouldDeleteResiScopes: [{ resi: "RESI-C", warehouseId: "wh-b" }],
};

test("user satu gudang tidak melihat resi gudang lain", () => {
  const dto = toSyncJobDto(job(scopes), { role: "WAREHOUSE_STAFF", warehouseId: "wh-a" });
  const body = JSON.stringify(dto);
  assert.deepEqual(dto.result?.toCreateResis, ["RESI-A"]);
  assert.deepEqual(dto.progress.toCreateResis, ["RESI-A"]);
  assert.equal(body.includes("RESI-B"), false);
  assert.equal(body.includes("RESI-C"), false);
  assert.equal(body.includes("wh-b"), false);
  assert.equal(body.includes("toCreateResiScopes"), false);
  assert.equal(body.includes("wouldDeleteResiScopes"), false);
});

test("kunci lanjutan internal tidak ikut ke klien", () => {
  const dto = toSyncJobDto(job({ pages: 2, _cf: { seen: ["RAHASIA-CF"] } }), {
    role: "OWNER",
    warehouseId: null,
  });
  const body = JSON.stringify(dto);
  assert.equal(body.includes("_cf"), false);
  assert.equal(body.includes("RAHASIA-CF"), false);
  assert.equal(dto.progress.pages, 2);
});

test("owner melihat resi semua gudang, daftar tanpa gudang tidak ikut", () => {
  const dto = toSyncJobDto(job(scopes), { role: "OWNER", warehouseId: null });
  assert.deepEqual(dto.result?.toCreateResis, ["RESI-A", "RESI-B"]);
  assert.deepEqual(dto.result?.wouldDeleteResis, ["RESI-C"]);

  const legacy = toSyncJobDto(job({ toCreateResis: ["RESI-RAHASIA"], wouldDeleteResis: ["RESI-LAIN"] }), {
    role: "OWNER",
    warehouseId: null,
  });
  const legacyBody = JSON.stringify(legacy);
  assert.equal(legacyBody.includes("RESI-RAHASIA"), false);
  assert.equal(legacyBody.includes("RESI-LAIN"), false);
  assert.equal(legacy.result?.toCreateResis, undefined);
});
