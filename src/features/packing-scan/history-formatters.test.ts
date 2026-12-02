import assert from "node:assert/strict";
import test from "node:test";
import {
  formatChannelLabel,
  formatHistoryDateTime,
  getClaimDisplayMeta,
  getReturnReceiptMeta,
  getReturnSlaInfo,
  summarizeHistoryItems,
} from "./history-formatters";

test("formatChannelLabel handles known and fallback channels", () => {
  assert.equal(formatChannelLabel("mengantar"), "Mengantar");
  assert.equal(formatChannelLabel("shopee"), "Shopee");
  assert.equal(formatChannelLabel("tiktok"), "TikTok");
  assert.equal(formatChannelLabel("scalev"), "Scalev");
  assert.equal(formatChannelLabel("lazada"), "Lazada");
  assert.equal(formatChannelLabel(" "), "—");
});

test("formatHistoryDateTime handles null, invalid, and valid ISO timestamps", () => {
  assert.deepEqual(formatHistoryDateTime(null), { date: "—", time: "", full: "—" });
  assert.deepEqual(formatHistoryDateTime("bukan-tanggal"), { date: "—", time: "", full: "—" });

  const sample = formatHistoryDateTime("2026-12-02T05:34:00.000Z");
  assert.notEqual(sample.date, "—");
  assert.ok(sample.time.length > 0);
  assert.ok(sample.full.includes(sample.date));
});

test("getReturnSlaInfo handles 7-day boundary tones accurately", () => {
  const created = new Date(2026, 11, 1, 20, 15, 0).toISOString();

  const plus4 = getReturnSlaInfo(created, new Date(2026, 11, 4, 9, 0, 0));
  assert.equal(plus4.daysRemaining, 4);
  assert.equal(plus4.label, "4 hari lagi");
  assert.equal(plus4.tone, "success");

  const plus3 = getReturnSlaInfo(created, new Date(2026, 11, 5, 9, 0, 0));
  assert.equal(plus3.daysRemaining, 3);
  assert.equal(plus3.label, "3 hari lagi");
  assert.equal(plus3.tone, "warning");

  const plus1 = getReturnSlaInfo(created, new Date(2026, 11, 7, 9, 0, 0));
  assert.equal(plus1.daysRemaining, 1);
  assert.equal(plus1.label, "1 hari lagi");
  assert.equal(plus1.tone, "warning");

  const zero = getReturnSlaInfo(created, new Date(2026, 11, 8, 23, 0, 0));
  assert.equal(zero.daysRemaining, 0);
  assert.equal(zero.label, "Hari terakhir");
  assert.equal(zero.tone, "orange");

  const overdue = getReturnSlaInfo(created, new Date(2026, 11, 10, 8, 0, 0));
  assert.equal(overdue.daysRemaining, -2);
  assert.equal(overdue.label, "Lewat 2 hari");
  assert.equal(overdue.tone, "danger");
});

test("getReturnReceiptMeta combines status and condition into one semantic badge", () => {
  assert.deepEqual(getReturnReceiptMeta("pending", null), {
    label: "Belum diterima",
    variant: "warning",
  });
  assert.deepEqual(getReturnReceiptMeta("received", "GOOD"), {
    label: "Diterima · Baik",
    variant: "success",
  });
  assert.deepEqual(getReturnReceiptMeta("received", "DAMAGED"), {
    label: "Diterima · Rusak",
    variant: "danger",
  });
  assert.deepEqual(getReturnReceiptMeta("received", "DIFFERENT"), {
    label: "Diterima · Beda",
    variant: "orange",
  });
  assert.deepEqual(getReturnReceiptMeta("received", null), {
    label: "Diterima",
    variant: "success",
  });
});

test("getClaimDisplayMeta distinguishes non-mengantar, plain unsubmitted, and active claim badges", () => {
  assert.deepEqual(getClaimDisplayMeta("shopee", null), {
    kind: "none",
    label: "—",
    variant: null,
  });
  assert.deepEqual(getClaimDisplayMeta("mengantar", null), {
    kind: "plain",
    label: "Belum diajukan",
    variant: null,
  });
  assert.deepEqual(getClaimDisplayMeta("mengantar", "   "), {
    kind: "plain",
    label: "Belum diajukan",
    variant: null,
  });
  assert.deepEqual(getClaimDisplayMeta("mengantar", "statusDisapproved"), {
    kind: "badge",
    label: "Ditolak",
    variant: "danger",
  });
  assert.deepEqual(getClaimDisplayMeta("mengantar", "statusApproved"), {
    kind: "badge",
    label: "Disetujui",
    variant: "success",
  });
  assert.deepEqual(getClaimDisplayMeta("mengantar", "statusCustomNew"), {
    kind: "badge",
    label: "statusCustomNew",
    variant: "neutral",
  });
});

test("summarizeHistoryItems caps visible items and sums total quantity", () => {
  const empty = summarizeHistoryItems([]);
  assert.deepEqual(empty, { visible: [], hiddenCount: 0, totalQty: 0 });

  const two = summarizeHistoryItems([{ quantity: 1 }, { quantity: 3 }]);
  assert.equal(two.visible.length, 2);
  assert.equal(two.hiddenCount, 0);
  assert.equal(two.totalQty, 4);

  const five = summarizeHistoryItems([
    { quantity: 1 },
    { quantity: 2 },
    { quantity: 1 },
    { quantity: 4 },
    { quantity: 2 },
  ]);
  assert.equal(five.visible.length, 2);
  assert.equal(five.hiddenCount, 3);
  assert.equal(five.totalQty, 10);
});
