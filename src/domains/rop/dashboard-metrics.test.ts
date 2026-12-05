import assert from "node:assert/strict";
import test from "node:test";
import {
  computeDashboardSummary,
  computeDoi,
  filterAndSortDashboardItems,
} from "./dashboard-metrics";
import { sanitizeRopForRole, type RopSnapshot } from "./rop-cache";
import type { GacorRopSignal, RopResult } from "./types";

function makeSignal(overrides: Partial<GacorRopSignal> = {}): GacorRopSignal {
  return {
    parentSku: "KRS",
    stage: "WINNING",
    settledAp7d: 500_000,
    settledIncomplete: false,
    settledSpend7d: 1_000_000,
    spendRecent3d: 400_000,
    adAgeDays: 20,
    firstSpendDate: "2026-11-08",
    ...overrides,
  };
}

function makeItem(overrides: Partial<RopResult> = {}): RopResult {
  return {
    productId: "p-1",
    sku: "KRS-M",
    name: "Korset M",
    category: "Fashion",
    unit: "pcs",
    leadTimeDays: 5,
    effectiveLeadTimeDays: 3,
    smartAvg: 10,
    avg3d: 10,
    avg7d: 10,
    avg14d: 10,
    avg30d: 10,
    velocity: 10,
    rop: 40,
    orderQty: 0,
    poActiveQty: 0,
    poPendingQty: 0,
    pendingOrderQty: 0,
    targetDays: 8,
    totalStock: 100,
    stockByWarehouse: [{ warehouseName: "Kediri", quantity: 100 }],
    status: "HEALTHY",
    isNewProduct: false,
    isOutOfStock: false,
    momentum: "stable",
    stage: "WINNING",
    pendingOnly: false,
    ropPolicy: "WINNING_SAFE",
    gacorSignal: makeSignal(),
    reorderEnabled: true,
    adOffHint: false,
    resumeHint: false,
    velocitySpikeHint: false,
    ...overrides,
  };
}

test("computeDashboardSummary menjaga 5 status MECE = 100% katalog dan 3 segmen komposisi = 100% nilai stok", () => {
  const items: RopResult[] = [
    // HEALTHY: stok 50 × 10_000 = 500_000
    makeItem({ productId: "ok-1", sku: "A-1", totalStock: 50, smartAvg: 10, status: "HEALTHY" }),
    // HEALTHY produk baru: stok 10 × 10_000 = 100_000
    makeItem({ productId: "new-1", sku: "A-2", totalStock: 10, smartAvg: 0, status: "HEALTHY", isNewProduct: true }),
    // REORDER: stok 10 × 20_000 = 200_000, orderQty 40 × 20_000 = 800_000
    makeItem({
      productId: "al-1",
      sku: "B-1",
      totalStock: 10,
      smartAvg: 10,
      orderQty: 40,
      status: "REORDER",
      velocitySpikeHint: true,
    }),
    // REORDER habis: stok 0, orderQty 30 (tanpa HPP)
    makeItem({
      productId: "oos-1",
      sku: "B-2",
      totalStock: 0,
      smartAvg: 5,
      orderQty: 30,
      status: "REORDER",
      isOutOfStock: true,
    }),
    // SLOW_MOVING: stok 100 × 15_000 = 1_500_000
    makeItem({
      productId: "sl-1",
      sku: "C-1",
      totalStock: 100,
      smartAvg: 2,
      status: "SLOW_MOVING",
      momentum: "falling",
      adOffHint: true,
      stage: "IKLAN_MATI",
    }),
    // DEAD_STOCK sekaligus Stop Restock: stok 20 × 25_000 = 500_000
    makeItem({
      productId: "ds-1",
      sku: "D-1",
      totalStock: 20,
      smartAvg: 0,
      status: "DEAD_STOCK",
      reorderEnabled: false,
      resumeHint: true,
      stage: "NON_ADS",
      gacorSignal: null,
    }),
    // INACTIVE: stok 0, 0 jualan
    makeItem({
      productId: "in-1",
      sku: "E-1",
      totalStock: 0,
      smartAvg: 0,
      status: "INACTIVE",
      isOutOfStock: true,
      stage: "NON_ADS",
      gacorSignal: null,
    }),
  ];

  const hppMap: Record<string, number> = {
    "ok-1": 10_000,
    "new-1": 10_000,
    "al-1": 20_000,
    "sl-1": 15_000,
    "ds-1": 25_000,
  };

  const summary = computeDashboardSummary(items, hppMap);

  // Total 5 bucket MECE harus persis sama dengan totalMonitored
  assert.equal(
    summary.alertCount +
      summary.healthyCount +
      summary.slowMovingCount +
      summary.deadstockCount +
      summary.inactiveCount,
    summary.totalMonitored,
  );
  assert.equal(summary.totalMonitored, 7);
  assert.equal(summary.totalUnits, 190);
  assert.equal(summary.totalStockValue, 2_800_000);

  assert.equal(summary.alertCount, 2);
  assert.equal(summary.outOfStockCount, 1);
  assert.equal(summary.alertValue, 800_000);
  assert.equal(summary.alertNoHpp, 1);

  assert.equal(summary.healthyCount, 2);
  assert.equal(summary.newProductCount, 1);
  assert.equal(summary.slowMovingCount, 1);
  assert.equal(summary.slowValue, 1_500_000);
  assert.equal(summary.deadstockCount, 1);
  assert.equal(summary.deadstockValue, 500_000);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.stoppedRestockCount, 1);

  // 3 segmen komposisi modal harus menjumlah tepat ke totalStockValue & totalUnits
  const compValueSum = summary.composition.reduce((acc, s) => acc + s.value, 0);
  const compUnitSum = summary.composition.reduce((acc, s) => acc + s.units, 0);
  assert.equal(compValueSum, summary.totalStockValue);
  assert.equal(compUnitSum, summary.totalUnits);
});

test("computeDashboardSummary menangani array kosong tanpa NaN", () => {
  const summary = computeDashboardSummary([], {});
  assert.equal(summary.totalMonitored, 0);
  assert.equal(summary.totalStockValue, 0);
  assert.equal(summary.composition.every((s) => s.pctByValue === 0 && s.pctByUnits === 0), true);
});

test("filterAndSortDashboardItems memfilter tab MECE, stage, restockFilter, search, dan sort", () => {
  const items: RopResult[] = [
    makeItem({ productId: "1", sku: "SKU-A", name: "Alpha", totalStock: 10, smartAvg: 1, status: "SLOW_MOVING", stage: "WINNING" }),
    makeItem({ productId: "2", sku: "SKU-B", name: "Beta", totalStock: 50, smartAvg: 1, status: "SLOW_MOVING", stage: "IKLAN_MATI", adOffHint: true, reorderEnabled: false }),
    makeItem({ productId: "3", sku: "SKU-C", name: "Gamma", totalStock: 30, smartAvg: 1, status: "SLOW_MOVING", stage: "IKLAN_MATI" }),
  ];
  const hppMap = { "1": 100_000, "2": 10_000, "3": 50_000 };

  const slowAll = filterAndSortDashboardItems(items, hppMap, {
    tab: "slow",
    stage: "ALL",
    search: "",
    sortKey: "stockValue",
    sortDir: "desc",
  });
  assert.deepEqual(slowAll.map((i) => i.sku), ["SKU-C", "SKU-A", "SKU-B"]);

  const slowStopped = filterAndSortDashboardItems(items, hppMap, {
    tab: "slow",
    stage: "ALL",
    restockFilter: "STOPPED",
    search: "",
    sortKey: "sku",
    sortDir: "asc",
  });
  assert.deepEqual(slowStopped.map((i) => i.sku), ["SKU-B"]);

  const adoffOnly = filterAndSortDashboardItems(items, hppMap, {
    tab: "adoff",
    stage: "ALL",
    search: "",
    sortKey: "sku",
    sortDir: "asc",
  });
  assert.deepEqual(adoffOnly.map((i) => i.sku), ["SKU-B"]);
});

test("computeDoi memperhitungkan stok fisik bebas setelah dikurangi pendingOrderQty", () => {
  assert.equal(computeDoi({ totalStock: 40, smartAvg: 0 }), 999);
  assert.equal(computeDoi({ totalStock: 0, smartAvg: 0 }), 0);
  assert.equal(computeDoi({ totalStock: 25, smartAvg: 5 }), 5);
  assert.equal(computeDoi({ totalStock: 25, pendingOrderQty: 15, smartAvg: 5 }), 2);
  assert.equal(computeDoi({ totalStock: 10, pendingOrderQty: 15, smartAvg: 0 }), 0);
});

test("computeDashboardSummary tetap menjaga invariant MECE ketika item Stop Restock berstatus REORDER", () => {
  const items: RopResult[] = [
    makeItem({
      productId: "stop-reorder",
      sku: "RMT-WRO-PTH",
      totalStock: 0,
      poActiveQty: 2,
      pendingOrderQty: 3,
      orderQty: 1,
      status: "REORDER",
      reorderEnabled: false,
      isOutOfStock: true,
    }),
  ];
  const summary = computeDashboardSummary(items, { "stop-reorder": 10_000 });
  assert.equal(summary.alertCount, 1);
  assert.equal(summary.stoppedRestockCount, 1);
  assert.equal(summary.alertValue, 10_000);
});

test("sanitizeRopForRole menghapus hppMap dan gacorSignal untuk role tanpa izin HPP", () => {
  const snapshot: RopSnapshot = {
    items: [makeItem({ productId: "p-1", stage: "WINNING", gacorSignal: makeSignal() })],
    hppMap: { "p-1": 45_000 },
    meta: {
      engine: "rop-v4-hybrid",
      gacorConnected: true,
      gacorAsOfDate: "2026-11-27",
      generatedAt: "2026-11-27T05:00:00.000Z",
      missingSalesDates: [],
      autoRestockSync: {
        lastRunAt: "2026-11-27T03:00:00.000Z",
        asOfDate: "2026-11-27",
        trigger: "CRON",
        status: "SUCCEEDED",
        reason: null,
        checkedCount: 10,
        stoppedCount: 2,
        resumedCount: 1,
        totalStoppedAdProducts: 3,
        totalActiveAdProducts: 7,
        totalSpendToday: 250_000,
      },
    },
  };

  const masked = sanitizeRopForRole(snapshot, false);
  assert.deepEqual(masked.hppMap, {});
  assert.equal(masked.items[0]?.gacorSignal, null);
  assert.equal(masked.items[0]?.stage, "WINNING");
  assert.equal(masked.meta.autoRestockSync?.totalSpendToday, null);

  const allowed = sanitizeRopForRole(snapshot, true);
  assert.equal(allowed.hppMap["p-1"], 45_000);
  assert.notEqual(allowed.items[0]?.gacorSignal, null);
  assert.equal(allowed.meta.autoRestockSync?.totalSpendToday, 250_000);
});
