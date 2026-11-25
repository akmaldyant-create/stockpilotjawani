import assert from "node:assert/strict";
import test from "node:test";
import { pollDecision } from "./sync-job-progress";

test("poll HTTP gagal tidak mengakhiri job yang masih berjalan", () => {
  assert.equal(pollDecision({ ok: false, status: null }), "retry");
  assert.equal(pollDecision({ ok: false, status: "RUNNING" }), "retry");
  assert.equal(pollDecision({ ok: true, status: null }), "retry");
  assert.equal(pollDecision({ ok: true, status: "RUNNING" }), "continue");
  assert.equal(pollDecision({ ok: true, status: "QUEUED" }), "continue");
  assert.equal(pollDecision({ ok: true, status: "SUCCEEDED" }), "done");
  assert.equal(pollDecision({ ok: true, status: "FAILED" }), "done");
});
