import assert from "node:assert/strict";
import test from "node:test";
import { buildDailySalesSeries } from "./daily-sales-series";

const TODAY = new Date("2026-12-04T00:00:00Z");

function daysBefore(days: number): Date {
  return new Date(TODAY.getTime() - days * 24 * 60 * 60 * 1000);
}

test("mengisi 0 untuk seluruh hari ketika data kosong", () => {
  const series = buildDailySalesSeries([], TODAY, 30);
  assert.equal(series.length, 30);
  assert.equal(series[0]?.date, "2026-11-04");
  assert.equal(series[29]?.date, "2026-12-03");
  assert.ok(series.every((point) => point.quantity === 0));
});

test("menggabungkan penjualan multi-channel di tanggal yang sama dan mengisi hari kosong dengan 0", () => {
  const series = buildDailySalesSeries(
    [
      { date: daysBefore(3), quantity: 4 },
      { date: daysBefore(3), quantity: 6 },
      { date: "2026-12-03T12:00:00.000Z", quantity: 5 },
    ],
    TODAY,
    7,
  );

  assert.equal(series.length, 7);
  assert.deepEqual(
    series.map((p) => [p.date, p.quantity]),
    [
      ["2026-11-27", 0],
      ["2026-11-28", 0],
      ["2026-11-29", 0],
      ["2026-11-30", 0],
      ["2026-12-01", 10],
      ["2026-12-02", 0],
      ["2026-12-03", 5],
    ],
  );
});

test("mengecualikan hari berjalan (daysAgo=0), data di luar jendela, dan qty <= 0", () => {
  const series = buildDailySalesSeries(
    [
      { date: TODAY, quantity: 99 },
      { date: daysBefore(31), quantity: 50 },
      { date: daysBefore(2), quantity: -3 },
      { date: daysBefore(1), quantity: 7 },
    ],
    TODAY,
    30,
  );

  assert.equal(series.length, 30);
  assert.equal(series.reduce((sum, p) => sum + p.quantity, 0), 7);
  assert.equal(series[29]?.date, "2026-12-03");
  assert.equal(series[29]?.quantity, 7);
});
