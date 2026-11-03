import assert from "node:assert/strict";
import test from "node:test";
import { RTS_RANGE_DAYS, shouldDeleteMissingReturns } from "./rts-sync-policy";

test("sync RTS hanya menarik 30 hari", () => {
  assert.equal(RTS_RANGE_DAYS, 30);
});

test("simpan parsial tidak menghapus retur yang tidak muncul", () => {
  assert.equal(shouldDeleteMissingReturns(false, false), false);
  assert.equal(shouldDeleteMissingReturns(false, true), false);
  assert.equal(shouldDeleteMissingReturns(true, true), false);
  assert.equal(shouldDeleteMissingReturns(true, false), true);
});
