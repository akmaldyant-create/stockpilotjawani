import assert from "node:assert/strict";
import test from "node:test";
import { leadDays, median, MIN_RELIABLE_90D, summarizeReceived } from "./supplier-performance";

const day = (iso: string) => new Date(iso);

test("median ganjil dan genap", () => {
  assert.equal(median([]), null);
  assert.equal(median([4]), 4);
  assert.equal(median([1, 9, 3]), 3);
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test("lead time negatif tidak dipakai", () => {
  assert.equal(leadDays(day("2026-05-02T00:00:00Z"), day("2026-05-01T00:00:00Z")), null);
  assert.equal(leadDays(day("2026-05-01T00:00:00Z"), day("2026-05-04T00:00:00Z")), 3);
});

test("satu PO besar tidak dihitung sebagai rusak berulang", () => {
  const stats = summarizeReceived([
    {
      id: "a",
      poNumber: "PO-1",
      orderDate: day("2026-05-01T00:00:00Z"),
      receivedDate: day("2026-05-06T00:00:00Z"),
      items: [{ quantity: 9990, receivedQty: 9390, damagedQty: 0, sku: "KCM", name: "Kacamata" }],
    },
    {
      id: "b",
      poNumber: "PO-2",
      orderDate: day("2026-06-01T00:00:00Z"),
      receivedDate: day("2026-06-03T00:00:00Z"),
      items: [{ quantity: 10, receivedQty: 10, damagedQty: 0, sku: "KCM", name: "Kacamata" }],
    },
  ]);

  assert.equal(stats.posWithGap, 1);
  assert.equal(stats.posWithGapPct, 50);
  assert.equal(stats.gapQty, 600);
  assert.equal(stats.orderedQty, 10000);
  assert.equal(stats.gapPct, 6);
  assert.equal(stats.damagedQty, 0);
  assert.equal(stats.reliable, false);
  assert.deepEqual(stats.monthly, []);
  assert.equal(stats.gapPos[0].shortQty, 600);
});

test("rusak tidak masuk stok dan kurang dihitung terpisah", () => {
  const stats = summarizeReceived([
    {
      id: "a",
      poNumber: "PO-1",
      orderDate: day("2026-05-01T00:00:00Z"),
      receivedDate: day("2026-05-04T00:00:00Z"),
      items: [{ quantity: 10, receivedQty: 8, damagedQty: 1, sku: "KCM", name: "Kacamata" }],
    },
  ]);
  assert.equal(stats.gapQty, 2);
  assert.equal(stats.damagedQty, 1);
  assert.equal(stats.gapPos[0].shortQty, 1);
  assert.equal(stats.stockedQty, 8);
});

test("median tidak terseret satu PO sangat lama", () => {
  const pos = [3, 3, 3, 3, 3, 3, 3, 3, 3, 23].map((lead, index) => ({
    id: String(index),
    poNumber: `PO-${index}`,
    orderDate: day("2026-05-01T00:00:00Z"),
    receivedDate: day(new Date(Date.parse("2026-05-01T00:00:00Z") + lead * 86_400_000).toISOString()),
    items: [{ quantity: 1, receivedQty: 1, damagedQty: 0, sku: "A", name: "A" }],
  }));
  const stats = summarizeReceived(pos);
  assert.equal(stats.reliable, true);
  assert.equal(stats.medianLeadDays, 3);
  assert.ok((stats.meanLeadDays ?? 0) > stats.medianLeadDays);
  assert.equal(stats.monthly.length > 0, true);
});

test("summarizeReceived mendukung batas minimal 90 hari (MIN_RELIABLE_90D = 3)", () => {
  const makePos = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: String(index),
      poNumber: `PO-${index}`,
      orderDate: day("2026-10-01T00:00:00Z"),
      receivedDate: day("2026-10-04T00:00:00Z"),
      items: [{ quantity: 5, receivedQty: 5, damagedQty: 0, sku: "A", name: "A" }],
    }));

  assert.equal(summarizeReceived(makePos(2), { minReliable: MIN_RELIABLE_90D }).reliable, false);
  assert.equal(summarizeReceived(makePos(3), { minReliable: MIN_RELIABLE_90D }).reliable, true);
  assert.equal(summarizeReceived(makePos(3)).reliable, false);
});
