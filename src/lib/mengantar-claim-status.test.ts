import assert from "node:assert/strict";
import test from "node:test";
import {
  getMengantarClaimStatusLabel,
  getMengantarClaimStatusSortRank,
  normalizeMengantarClaimStatus,
} from "./mengantar-claim-status";

test("normalizeMengantarClaimStatus treats missing and blank values as not submitted", () => {
  assert.equal(normalizeMengantarClaimStatus(null), null);
  assert.equal(normalizeMengantarClaimStatus(undefined), null);
  assert.equal(normalizeMengantarClaimStatus(""), null);
  assert.equal(normalizeMengantarClaimStatus("   "), null);
  assert.equal(normalizeMengantarClaimStatus(123), null);
});

test("normalizeMengantarClaimStatus trims and preserves known or future statuses", () => {
  assert.equal(normalizeMengantarClaimStatus(" statusApproved "), "statusApproved");
  assert.equal(normalizeMengantarClaimStatus("statusFuture"), "statusFuture");
});

test("getMengantarClaimStatusLabel maps every documented API status", () => {
  assert.equal(getMengantarClaimStatusLabel(null), "Belum diajukan");
  assert.equal(getMengantarClaimStatusLabel("statusPending"), "Menunggu");
  assert.equal(getMengantarClaimStatusLabel("statusChecking"), "Sedang diperiksa");
  assert.equal(getMengantarClaimStatusLabel("statusApproved"), "Disetujui");
  assert.equal(getMengantarClaimStatusLabel("statusDisapproved"), "Ditolak");
  assert.equal(getMengantarClaimStatusLabel("statusAppeal"), "Banding");
  assert.equal(getMengantarClaimStatusLabel("statusFuture"), "statusFuture");
});

test("getMengantarClaimStatusSortRank follows the claim workflow", () => {
  const statuses = [
    null,
    "statusPending",
    "statusChecking",
    "statusApproved",
    "statusDisapproved",
    "statusAppeal",
    "statusFuture",
  ];
  assert.deepEqual(statuses.map(getMengantarClaimStatusSortRank), [0, 1, 2, 3, 4, 5, 6]);
});
