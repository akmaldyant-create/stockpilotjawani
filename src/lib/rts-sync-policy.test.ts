import assert from "node:assert/strict";
import test from "node:test";
import { RTS_RANGE_DAYS, shouldDeleteMissingReturns } from "./rts-sync-policy";

test("konstanta 30 hari tetap ada, tapi bukan alasan hapus retur yang belum di-scan", () => {
  assert.equal(RTS_RANGE_DAYS, 30);
  assert.equal(shouldDeleteMissingReturns(false, false), false);
  assert.equal(shouldDeleteMissingReturns(false, true), false);
  assert.equal(shouldDeleteMissingReturns(true, true), false);
  assert.equal(shouldDeleteMissingReturns(true, false), false);
});
