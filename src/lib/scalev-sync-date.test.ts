import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveScalevSyncDate,
  ScalevSyncDateError,
  wibDateString,
  wibYesterdayString,
} from "./scalev-sync-date.ts";

const NOW = new Date("2026-08-29T10:00:00.000Z"); // 17:00 WIB

test("kosong memakai kemarin WIB", () => {
  const resolved = resolveScalevSyncDate(null, NOW);
  assert.equal(resolved.wibDateStr, "2026-08-28");
  assert.equal(resolved.wibDateStr, wibYesterdayString(NOW));
  assert.equal(resolved.startUtc.toISOString(), "2026-08-27T17:00:00.000Z");
  assert.equal(resolved.endUtc.toISOString(), "2026-08-28T16:59:59.999Z");
});

test("today memakai hari ini WIB", () => {
  const resolved = resolveScalevSyncDate("today", NOW);
  assert.equal(resolved.wibDateStr, "2026-08-29");
  assert.equal(resolved.wibDateStr, wibDateString(NOW));
  assert.notEqual(resolved.wibDateStr, wibYesterdayString(NOW));
});

test("today tetap hari ini di pagi WIB (masih tanggal UTC kemarin)", () => {
  const resolved = resolveScalevSyncDate("today", new Date("2026-08-28T17:30:00.000Z"));
  assert.equal(resolved.wibDateStr, "2026-08-29");
});

test("tanggal eksplisit yang valid diterima", () => {
  const resolved = resolveScalevSyncDate("2026-08-20", NOW);
  assert.equal(resolved.wibDateStr, "2026-08-20");
});

test("tanggal masa depan ditolak", () => {
  assert.throws(
    () => resolveScalevSyncDate("2099-01-01", NOW),
    (error: unknown) => error instanceof ScalevSyncDateError && error.message.includes("masa depan"),
  );
});

test("format salah ditolak", () => {
  assert.throws(
    () => resolveScalevSyncDate("kemarin", NOW),
    (error: unknown) => error instanceof ScalevSyncDateError,
  );
  assert.throws(
    () => resolveScalevSyncDate("2026-13-40", NOW),
    (error: unknown) => error instanceof ScalevSyncDateError,
  );
});
