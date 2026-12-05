import assert from "node:assert/strict";
import test from "node:test";
import { computeInventoryHealth } from "./health-engine";
import { wibDayStartMs } from "./health-po-metrics";

const MS_PER_DAY = 86_400_000;
const TODAY_MS = wibDayStartMs(new Date("2026-12-05T00:00:00Z"));

function dayMsAgo(n: number): number {
  return TODAY_MS - n * MS_PER_DAY;
}

test("computeInventoryHealth menghitung komposisi modal (termasuk fosil), fill rate, aging, RTS, dan pencairan dead stock", () => {
  const result = computeInventoryHealth({
    todayDayMs: TODAY_MS,
    rangeDays: 14,
    warehouseId: null,
    warehouseName: null,
    warehouses: [{ id: "wh-1", name: "Kediri" }],
    products: [
      {
        id: "p-win",
        sku: "WIN-1",
        name: "Produk Winning",
        hpp: 20_000,
        smartAvg: 10,
        isWinningOrFast: true,
        currentStatus: "HEALTHY",
        currentStock: 50,
      },
      {
        id: "p-oos",
        sku: "WIN-OOS",
        name: "Winning Habis",
        hpp: 30_000,
        smartAvg: 10,
        isWinningOrFast: true,
        currentStatus: "REORDER",
        currentStock: 0,
      },
      {
        id: "p-fosil",
        sku: "FOSIL-1",
        name: "Produk Fosil",
        hpp: 50_000,
        smartAvg: 0,
        isWinningOrFast: false,
        currentStatus: "DEAD_STOCK",
        currentStock: 10,
      },
      {
        id: "p-never",
        sku: "NEVER-1",
        name: "Belum Pernah Laku",
        hpp: 10_000,
        smartAvg: 0,
        isWinningOrFast: false,
        currentStatus: "DEAD_STOCK",
        currentStock: 20,
      },
    ],
    mutations: [],
    salesRows: [
      // WIN-1 laku 10/hari selama 14 hari
      ...Array.from({ length: 14 }, (_, i) => ({
        productId: "p-win",
        dayMs: dayMsAgo(i),
        quantity: 10,
      })),
      // FOSIL-1 pernah laku 120 hari lalu, lalu bulan ini (Desember) cair 2 pcs!
      { productId: "p-fosil", dayMs: dayMsAgo(120), quantity: 5 },
      { productId: "p-fosil", dayMs: dayMsAgo(2), quantity: 2 },
    ],
    lastSaleDayByProduct: new Map([
      ["p-win", dayMsAgo(0)],
      ["p-oos", dayMsAgo(5)],
      ["p-fosil", dayMsAgo(2)],
    ]),
    returns30d: [
      { productId: "p-fosil", quantity: 3 },
      { productId: "p-win", quantity: 5 }, // WIN-1 status HEALTHY, tidak masuk RTS ke lambat/mati
    ],
    codUnitPriceByProduct: new Map([["p-fosil", 60_000]]),
    pos: [],
  });

  assert.equal(result.dailyCapital.length, 14);
  const latestCap = result.dailyCapital[result.dailyCapital.length - 1];
  assert.ok(latestCap);
  // p-win: 50 * 20k = 1jt aktif; p-never: 20 * 10k = 200k dead & fosil
  assert.equal(latestCap.activeValue, 1_000_000);
  assert.ok(latestCap.fossilValue >= 200_000);
  assert.ok(latestCap.nonFossilTotal <= latestCap.totalValue);

  // Fill Rate: WIN-OOS stok 0 dengan smartAvg 10 -> harus ada lost units & margin hilang > 0
  assert.ok(result.kpis.fillRateWinningPct < 100);
  assert.ok(result.kpis.lostUnitsWinning > 0);
  assert.ok(result.kpis.estLostMargin > 0);
  assert.ok(result.dailyFillRate[result.dailyFillRate.length - 1]?.topStockoutSkus.some((s) => s.sku === "WIN-OOS"));

  // RTS masuk ke stok lambat/mati hanya hitung p-fosil (3 pcs * 50k = 150k)
  assert.equal(result.rtsToSlowDead.units, 3);
  assert.equal(result.rtsToSlowDead.value, 150_000);
  assert.equal(result.rtsToSlowDead.skuCount, 1);

  // Aging buckets: p-never masuk "never"
  const neverBucket = result.agingBuckets.find((b) => b.key === "never");
  assert.equal(neverBucket?.skuCount, 1);
  assert.equal(neverBucket?.value, 200_000);

  // Pencairan dead stock Desember: p-fosil punya 0 sales 30 hari sebelum Des & jual 2 pcs di Des
  const dec = result.monthlyLiquidation[result.monthlyLiquidation.length - 1];
  assert.equal(dec?.liquidatedUnits, 2);
  assert.equal(dec?.hppCair, 100_000);
  assert.equal(dec?.estNetCash, Math.round(2 * 60_000 * 0.88));
});
