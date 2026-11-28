import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveGacorSignalForProduct,
  sanitizeGacorSignalsMap,
} from "./gacor-signals";
import {
  computeProductRopV4,
  resolveEffectiveLeadTimeDays,
  type ProductRopInput,
} from "./rop-v4-engine";
import type { GacorRopSignal } from "./types";

const TODAY = new Date("2026-11-28T00:00:00Z");

function daysBefore(days: number): Date {
  return new Date(TODAY.getTime() - days * 24 * 60 * 60 * 1000);
}

function makeInput(overrides: Partial<ProductRopInput> = {}): ProductRopInput {
  return {
    productId: "prod-1",
    sku: "KRS-M",
    name: "Korset M",
    category: "Fashion",
    unit: "pcs",
    leadTimeDays: 5,
    actualLeadTimeDays: null,
    reorderEnabled: true,
    totalStock: 0,
    stockByWarehouse: [],
    poActiveQty: 0,
    poPendingQty: 0,
    dailySales30d: [],
    firstSaleDate: null,
    gacorSignal: null,
    ...overrides,
  };
}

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

test("produk baru (TESTING) yang baru laku 1 hari 10 pcs tidak over-order seperti v3", () => {
  const result = computeProductRopV4(
    makeInput({
      totalStock: 0,
      firstSaleDate: daysBefore(1),
      dailySales30d: [{ date: daysBefore(1), quantity: 10 }],
      gacorSignal: makeSignal({ stage: "TESTING", adAgeDays: 2, settledSpend7d: 0, settledAp7d: null }),
    }),
    TODAY,
  );

  assert.equal(result.stage, "TESTING");
  assert.equal(result.momentum, "stable");
  assert.ok(Math.abs(result.smartAvg - 10 / 3) < 0.01);
  assert.equal(result.orderQty, 14);
});

test("penjualan hari berjalan (daysAgo = 0) tidak menggelembungkan avg3d / smartAvg", () => {
  const dailySales30d = [
    { date: daysBefore(0), quantity: 10 }, // hari ini (partial)
    ...Array.from({ length: 30 }, (_, i) => ({
      date: daysBefore(i + 1),
      quantity: 10,
    })),
  ];

  const result = computeProductRopV4(
    makeInput({
      totalStock: 100,
      firstSaleDate: daysBefore(30),
      dailySales30d,
      gacorSignal: makeSignal({ stage: "WINNING" }),
    }),
    TODAY,
  );

  assert.equal(result.avg3d, 10);
  assert.equal(result.avg7d, 10);
  assert.equal(result.avg14d, 10);
  assert.equal(result.avg30d, 10);
  assert.equal(result.smartAvg, 10);
});

test("produk TESTING tanpa order 3 hari terakhir mengembalikan orderQty = 0", () => {
  const result = computeProductRopV4(
    makeInput({
      totalStock: 0,
      firstSaleDate: daysBefore(6),
      dailySales30d: [{ date: daysBefore(5), quantity: 4 }],
      gacorSignal: makeSignal({ stage: "TESTING", adAgeDays: 6, settledSpend7d: 0, settledAp7d: null }),
    }),
    TODAY,
  );

  assert.equal(result.orderQty, 0);
});

test("produk WINNING aktif memakai LT efektif + safety 1d + buffer 4d (stable)", () => {
  const dailySales30d = Array.from({ length: 20 }, (_, i) => ({
    date: daysBefore(i + 1),
    quantity: 10,
  }));

  const stable = computeProductRopV4(
    makeInput({
      totalStock: 30,
      firstSaleDate: daysBefore(25),
      dailySales30d,
      gacorSignal: makeSignal({ stage: "WINNING" }),
    }),
    TODAY,
  );

  assert.equal(stable.stage, "WINNING");
  assert.equal(stable.effectiveLeadTimeDays, 3);
  assert.equal(stable.targetDays, 8);
  assert.ok(stable.orderQty > 0);
});

test("produk WATCH_BONCOS masuk mode defensif 3 hari saja", () => {
  const dailySales30d = Array.from({ length: 20 }, (_, i) => ({
    date: daysBefore(i + 1),
    quantity: 6,
  }));

  const result = computeProductRopV4(
    makeInput({
      totalStock: 5,
      firstSaleDate: daysBefore(20),
      dailySales30d,
      gacorSignal: makeSignal({ stage: "WATCH_BONCOS", settledAp7d: -150_000 }),
    }),
    TODAY,
  );

  assert.equal(result.stage, "WATCH_BONCOS");
  assert.equal(result.targetDays, 3);
  assert.equal(result.orderQty, 13);
});

test("produk IKLAN_MATI: 0 jika sales3d = 0, mode tipis 2 hari jika masih ada sisa sales organik", () => {
  const deadNoSales = computeProductRopV4(
    makeInput({
      totalStock: 2,
      firstSaleDate: daysBefore(20),
      dailySales30d: [{ date: daysBefore(6), quantity: 10 }],
      gacorSignal: makeSignal({ stage: "IKLAN_MATI", spendRecent3d: 0 }),
    }),
    TODAY,
  );
  assert.equal(deadNoSales.orderQty, 0);
  assert.equal(deadNoSales.adOffHint, true);

  const deadTailSales = computeProductRopV4(
    makeInput({
      totalStock: 1,
      firstSaleDate: daysBefore(20),
      dailySales30d: Array.from({ length: 10 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 6,
      })),
      gacorSignal: makeSignal({ stage: "IKLAN_MATI", spendRecent3d: 0 }),
    }),
    TODAY,
  );
  assert.equal(deadTailSales.targetDays, 2);
  assert.ok(deadTailSales.orderQty > 0 && deadTailSales.orderQty <= 12);
});

test("stok minus (< 0) terdeteksi isOutOfStock dan NaN pada input tidak merusak perhitungan", () => {
  const result = computeProductRopV4(
    makeInput({
      totalStock: -3,
      leadTimeDays: Number.NaN,
      firstSaleDate: daysBefore(15),
      dailySales30d: [
        { date: daysBefore(1), quantity: Number.NaN },
        { date: daysBefore(2), quantity: 6 },
      ],
      gacorSignal: makeSignal({ stage: "WINNING" }),
    }),
    TODAY,
  );

  assert.equal(result.isOutOfStock, true);
  assert.equal(result.status, "REORDER");
  assert.equal(result.effectiveLeadTimeDays, 3);
  assert.ok(Number.isFinite(result.orderQty));
});

test("klasifikasi 5 status MECE: INACTIVE, PO jalan stok 0 -> HEALTHY, grace 14 hari -> HEALTHY, >14 hari -> DEAD_STOCK, Stop Restock tidak menimpa status", () => {
  const inactive = computeProductRopV4(
    makeInput({ totalStock: 0, poActiveQty: 0, dailySales30d: [] }),
    TODAY,
  );
  assert.equal(inactive.status, "INACTIVE");
  assert.equal(inactive.isOutOfStock, true);

  const negativeInactive = computeProductRopV4(
    makeInput({ totalStock: -2, poActiveQty: 0, dailySales30d: [] }),
    TODAY,
  );
  assert.equal(negativeInactive.status, "INACTIVE");
  assert.equal(negativeInactive.isOutOfStock, true);

  const poOnWay = computeProductRopV4(
    makeInput({ totalStock: 0, poActiveQty: 15, dailySales30d: [] }),
    TODAY,
  );
  assert.equal(poOnWay.status, "HEALTHY");
  assert.equal(poOnWay.isOutOfStock, true);

  const newGrace = computeProductRopV4(
    makeInput({
      totalStock: 20,
      firstReceivedDate: daysBefore(5),
      dailySales30d: [],
    }),
    TODAY,
  );
  assert.equal(newGrace.status, "HEALTHY");
  assert.equal(newGrace.isNewProduct, true);

  const deadStock = computeProductRopV4(
    makeInput({
      totalStock: 20,
      firstReceivedDate: daysBefore(25),
      dailySales30d: [],
    }),
    TODAY,
  );
  assert.equal(deadStock.status, "DEAD_STOCK");
  assert.equal(deadStock.isNewProduct, false);

  const pausedSlow = computeProductRopV4(
    makeInput({
      totalStock: 100,
      reorderEnabled: false,
      firstSaleDate: daysBefore(20),
      dailySales30d: Array.from({ length: 10 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 1,
      })),
    }),
    TODAY,
  );
  assert.equal(pausedSlow.status, "SLOW_MOVING");
  assert.equal(pausedSlow.orderQty, 0);
});

test("resolveEffectiveLeadTimeDays menghormati lead time aktual (>= 0) & custom lead time panjang", () => {
  assert.equal(resolveEffectiveLeadTimeDays(5, null), 3);
  assert.equal(resolveEffectiveLeadTimeDays(14, null), 14);
  assert.equal(resolveEffectiveLeadTimeDays(5, 4.2), 4);
  assert.equal(resolveEffectiveLeadTimeDays(5, 0.5), 2);
  assert.equal(resolveEffectiveLeadTimeDays(Number.NaN, null), 3);
});

test("resolveGacorSignalForProduct tidak fall-through dari parentSku eksplisit ke prefix SKU lain", () => {
  const signals: Record<string, GacorRopSignal> = {
    KRS: makeSignal({ parentSku: "KRS" }),
    "OTM-STL": makeSignal({ parentSku: "OTM-STL" }),
  };

  assert.equal(resolveGacorSignalForProduct({ parentSku: "krs", sku: "X-1" }, signals)?.parentSku, "KRS");
  // parentSku eksplisit KRS-PRO tidak boleh mencuri sinyal milik KRS!
  assert.equal(resolveGacorSignalForProduct({ parentSku: "KRS-PRO", sku: "KRS-PRO-L" }, signals), null);
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "OTM-STL" }, signals)?.parentSku, "OTM-STL");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "KRS-XL" }, signals)?.parentSku, "KRS");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "UNKNOWN" }, signals), null);
});

test("sanitizeGacorSignalsMap menolak array dan menyaring stage tidak valid", () => {
  assert.deepEqual(sanitizeGacorSignalsMap([]), {});
  const sanitized = sanitizeGacorSignalsMap({
    krs: makeSignal({ parentSku: "KRS" }),
    bad: { ...makeSignal({ parentSku: "BAD" }), stage: "UNKNOWN_STAGE" },
  });
  assert.ok(sanitized["KRS"]);
  assert.equal(sanitized["BAD"], undefined);
});
