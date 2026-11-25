import assert from "node:assert/strict";
import test from "node:test";
import { formatRtsSyncToastDetail, pollDecision, pollErrorMessage, SYNC_JOB_POLL_FAILURE_LIMIT } from "./sync-job-progress";

test("poll HTTP gagal tidak mengakhiri job yang masih berjalan", () => {
  assert.equal(pollDecision({ ok: false, status: null, consecutiveFailures: 0 }), "retry");
  assert.equal(pollDecision({ ok: false, status: "RUNNING", consecutiveFailures: 0 }), "retry");
  assert.equal(pollDecision({ ok: true, status: null, consecutiveFailures: 0 }), "retry");
  assert.equal(pollDecision({ ok: true, status: "RUNNING" }), "continue");
  assert.equal(pollDecision({ ok: true, status: "QUEUED" }), "continue");
  assert.equal(pollDecision({ ok: true, status: "SUCCEEDED" }), "done");
  assert.equal(pollDecision({ ok: true, status: "FAILED" }), "done");
});

test("poll berhenti pada 404 atau setelah gagal berturut-turut", () => {
  assert.equal(pollDecision({ ok: false, httpStatus: 404, consecutiveFailures: 0 }), "error");
  assert.equal(pollErrorMessage(404), "Job tidak ditemukan.");
  assert.equal(pollDecision({ ok: false, httpStatus: 500, consecutiveFailures: SYNC_JOB_POLL_FAILURE_LIMIT - 2 }), "retry");
  assert.equal(pollDecision({ ok: false, httpStatus: 500, consecutiveFailures: SYNC_JOB_POLL_FAILURE_LIMIT - 1 }), "error");
  assert.equal(pollErrorMessage(500), "Status sync tidak terbaca. Muat ulang halaman.");
});

test("toast RTS memakai created + fullUpdated + claimUpdated, bukan field upserted", () => {
  const detail = formatRtsSyncToastDetail({
    upserted: 0,
    created: 2,
    fullUpdated: 3,
    claimUpdated: 1,
    deleted: 4,
    fetched: 10,
  });
  assert.equal(detail, "6 di-upsert, 4 dihapus, 10 dari API");
  assert.equal(formatRtsSyncToastDetail(null), "0 di-upsert, 0 dihapus, 0 dari API");
});
