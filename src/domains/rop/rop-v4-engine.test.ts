import assert from "node:assert/strict";
import test from "node:test";
import {
  clearGacorSignalsCache,
  fetchGacorRopSignals,
  resolveGacorSignalForProduct,
  sanitizeGacorSignalsMap,
} from "./gacor-signals";
import {
  computePercentile,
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

test("produk baru (TESTING) memakai aturan ketat ROP 2 hari dan Target 3 hari", () => {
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
  assert.equal(result.ropPolicy, "TESTING_TIGHT");
  assert.equal(result.pendingOnly, false);
  assert.equal(result.momentum, "stable");
  assert.ok(Math.abs(result.smartAvg - 10 / 3) < 0.01);
  assert.equal(result.targetDays, 3);
  assert.ok(Math.abs(result.rop - (20 / 3)) < 0.01);
  assert.equal(result.orderQty, 10);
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

test("produk WINNING aktif tetap aman memakai P75/P90 + ceil(LT) + safety 1d + buffer nyaman", () => {
  const dailySales30d = Array.from({ length: 25 }, (_, i) => ({
    date: daysBefore(i + 1),
    quantity: 10,
  }));

  const fastWinning = computeProductRopV4(
    makeInput({
      totalStock: 30,
      actualLeadTimeDays: 3.0,
      actualLeadTimeP75Days: 3.4,
      actualLeadTimeP90Days: 4.2,
      firstSaleDate: daysBefore(25),
      dailySales30d,
      gacorSignal: makeSignal({ stage: "WINNING" }),
    }),
    TODAY,
  );

  assert.equal(fastWinning.stage, "WINNING");
  assert.equal(fastWinning.ropPolicy, "WINNING_SAFE");
  assert.equal(fastWinning.pendingOnly, false);
  // smartAvg = 10 (cepat) -> pakai P90 (4.2) dibulatkan ke atas = 5 hari
  assert.equal(fastWinning.effectiveLeadTimeDays, 5);
  assert.equal(fastWinning.targetDays, 9); // 5 + 1 safety + 3 buffer
  assert.ok(fastWinning.orderQty > 0);

  const regularWinning = computeProductRopV4(
    makeInput({
      totalStock: 10,
      actualLeadTimeDays: 3.0,
      actualLeadTimeP75Days: 3.4,
      actualLeadTimeP90Days: 4.2,
      firstSaleDate: daysBefore(25),
      dailySales30d: Array.from({ length: 25 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 4,
      })),
      gacorSignal: makeSignal({ stage: "WINNING" }),
    }),
    TODAY,
  );
  // smartAvg = 4 -> pakai P75 (3.4) dibulatkan ke atas = 4 hari
  assert.equal(regularWinning.effectiveLeadTimeDays, 4);
  assert.equal(regularWinning.targetDays, 8);
});

test("produk WATCH_BONCOS dan IKLAN_MATI masuk mode Pending-Only (0 forecast, beli pas tutup defisit)", () => {
  const dailySales30d = Array.from({ length: 20 }, (_, i) => ({
    date: daysBefore(i + 1),
    quantity: 6,
  }));

  const boncosNoDeficit = computeProductRopV4(
    makeInput({
      totalStock: 5,
      pendingOrderQty: 2,
      firstSaleDate: daysBefore(20),
      dailySales30d,
      gacorSignal: makeSignal({ stage: "WATCH_BONCOS", settledAp7d: -150_000 }),
    }),
    TODAY,
  );

  assert.equal(boncosNoDeficit.stage, "WATCH_BONCOS");
  assert.equal(boncosNoDeficit.pendingOnly, true);
  assert.equal(boncosNoDeficit.ropPolicy, "PENDING_ONLY");
  assert.equal(boncosNoDeficit.targetDays, 0);
  assert.equal(boncosNoDeficit.orderQty, 0);

  const boncosDeficit = computeProductRopV4(
    makeInput({
      totalStock: 5,
      pendingOrderQty: 11,
      firstSaleDate: daysBefore(20),
      dailySales30d,
      gacorSignal: makeSignal({ stage: "WATCH_BONCOS", settledAp7d: -150_000 }),
    }),
    TODAY,
  );
  assert.equal(boncosDeficit.status, "REORDER");
  assert.equal(boncosDeficit.orderQty, 6);
});

test("produk IKLAN_MATI selalu Pending-Only (0 tanpa defisit, pas defisit bila ada order antre)", () => {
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
  assert.equal(deadNoSales.pendingOnly, true);
  assert.equal(deadNoSales.stage, "IKLAN_MATI");
  assert.equal(deadNoSales.adOffHint, false);
  // Sisa stok Iklan Mati tetap terekspos di SLOW_MOVING agar modal mati tidak bersembunyi di HEALTHY
  assert.equal(deadNoSales.status, "SLOW_MOVING");

  const deadTailNoDeficit = computeProductRopV4(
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
  assert.equal(deadTailNoDeficit.pendingOnly, true);
  assert.equal(deadTailNoDeficit.targetDays, 0);
  assert.equal(deadTailNoDeficit.orderQty, 0);
});

test("NON_ADS pelan (<2 pcs/hari atau umur <30 hari) -> Pending-Only; NON_ADS Evergreen (>=30h & >=2 pcs/hr) -> LT_P75 + buffer tipis", () => {
  const slowNonAds = computeProductRopV4(
    makeInput({
      totalStock: 1,
      pendingOrderQty: 4,
      firstSaleDate: daysBefore(40),
      dailySales30d: Array.from({ length: 30 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 1,
      })),
      gacorSignal: null,
    }),
    TODAY,
  );
  assert.equal(slowNonAds.stage, "NON_ADS");
  assert.equal(slowNonAds.pendingOnly, true);
  assert.equal(slowNonAds.ropPolicy, "PENDING_ONLY");
  assert.equal(slowNonAds.orderQty, 3);

  const youngNonAds = computeProductRopV4(
    makeInput({
      totalStock: 1,
      firstSaleDate: daysBefore(20),
      dailySales30d: Array.from({ length: 20 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 5,
      })),
      gacorSignal: null,
    }),
    TODAY,
  );
  assert.equal(youngNonAds.pendingOnly, true);
  assert.equal(youngNonAds.orderQty, 0);

  const evergreen = computeProductRopV4(
    makeInput({
      totalStock: 5,
      actualLeadTimeDays: 3.0,
      actualLeadTimeP75Days: 3.2,
      firstSaleDate: daysBefore(45),
      dailySales30d: Array.from({ length: 30 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 3,
      })),
      gacorSignal: null,
    }),
    TODAY,
  );
  assert.equal(evergreen.stage, "NON_ADS");
  assert.equal(evergreen.pendingOnly, false);
  assert.equal(evergreen.ropPolicy, "NON_ADS_EVERGREEN");
  // LT P75 = 3.2 -> Math.ceil = 4 hari; buffer stable = 2 hari -> targetDays = 6
  assert.equal(evergreen.effectiveLeadTimeDays, 4);
  assert.equal(evergreen.targetDays, 6);
  assert.equal(evergreen.orderQty, 13); // 3 * 6 - 5 = 13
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

test("resolveEffectiveLeadTimeDays membulatkan ke atas (Math.ceil) & computePercentile akurat", () => {
  assert.equal(resolveEffectiveLeadTimeDays(5, null), 3);
  assert.equal(resolveEffectiveLeadTimeDays(14, null), 14);
  assert.equal(resolveEffectiveLeadTimeDays(5, 3.1), 4);
  assert.equal(resolveEffectiveLeadTimeDays(5, 4.2), 5);
  assert.equal(resolveEffectiveLeadTimeDays(5, 0.5), 2);
  assert.equal(resolveEffectiveLeadTimeDays(Number.NaN, null), 3);
  assert.equal(computePercentile([2, 3, 4, 5], 0.5), 3.5);
  assert.equal(computePercentile([2, 3, 4, 5], 0.75), 4.25);
});

test("resolveGacorSignalForProduct tidak fall-through dari parentSku eksplisit ke prefix SKU lain", () => {
  const signals: Record<string, GacorRopSignal> = {
    KRS: makeSignal({ parentSku: "KRS" }),
    "OTM-STL": makeSignal({ parentSku: "OTM-STL" }),
    "PKN-VLF": makeSignal({ parentSku: "PKN-VLF" }),
    "KCM-BXO": makeSignal({ parentSku: "KCM-BXO" }),
    "A-B-C": makeSignal({ parentSku: "A-B-C" }),
  };

  assert.equal(resolveGacorSignalForProduct({ parentSku: "krs", sku: "X-1" }, signals)?.parentSku, "KRS");
  // parentSku eksplisit KRS-PRO tidak boleh mencuri sinyal milik KRS!
  assert.equal(resolveGacorSignalForProduct({ parentSku: "KRS-PRO", sku: "KRS-PRO-L" }, signals), null);
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "OTM-STL" }, signals)?.parentSku, "OTM-STL");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "OTM--STL-" }, signals)?.parentSku, "OTM-STL");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "PKN-VLF-Cream,L" }, signals)?.parentSku, "PKN-VLF");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "KCM-BXO-CM-3040" }, signals)?.parentSku, "KCM-BXO");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "A-B-C-XL" }, signals)?.parentSku, "A-B-C");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "KRS-XL" }, signals)?.parentSku, "KRS");
  assert.equal(resolveGacorSignalForProduct({ parentSku: null, sku: "UNKNOWN" }, signals), null);
});

test("fetchGacorRopSignals memakai cache segar 60 detik dan stale fallback maksimal 30 menit saat gagal", async () => {
  const prevUrl = process.env.GACOR_BASE_URL;
  const prevToken = process.env.GACOR_ROP_SIGNALS_TOKEN;
  process.env.GACOR_BASE_URL = "https://gacor.example.com";
  process.env.GACOR_ROP_SIGNALS_TOKEN = "test-token";
  clearGacorSignalsCache();

  try {
    let fetchCalls = 0;
    const t0 = 1_700_000_000_000;
    const okRes = await fetchGacorRopSignals({
      now: t0,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            asOfDate: "2026-12-01",
            signals: { "PKN-VLF": makeSignal({ parentSku: "PKN-VLF", stage: "WINNING" }) },
          }),
          { status: 200 },
        );
      },
    });
    assert.equal(okRes.available, true);
    assert.equal(okRes.signals["PKN-VLF"]?.stage, "WINNING");
    assert.equal(fetchCalls, 1);

    // Dalam 60 detik -> pakai cache segar tanpa memanggil fetchImpl lagi
    const cachedRes = await fetchGacorRopSignals({
      now: t0 + 30_000,
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error("should not be called");
      },
    });
    assert.equal(cachedRes.available, true);
    assert.equal(fetchCalls, 1);

    // bypassCache -> memaksa fetch ulang meski masih dalam TTL 60 detik
    const bypassedRes = await fetchGacorRopSignals({
      now: t0 + 40_000,
      bypassCache: true,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            asOfDate: "2026-12-01",
            signals: { "PKN-VLF": makeSignal({ parentSku: "PKN-VLF", stage: "TESTING" }) },
          }),
          { status: 200 },
        );
      },
    });
    assert.equal(bypassedRes.signals["PKN-VLF"]?.stage, "TESTING");
    assert.equal(fetchCalls, 2);

    // Gagal (HTTP 503) pada +5 menit -> fallback ke cache terakhir tanpa memperpanjang expiresAt
    const staleRes = await fetchGacorRopSignals({
      now: t0 + 40_000 + 5 * 60_000,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response("error", { status: 503 });
      },
    });
    assert.equal(staleRes.available, true);
    assert.equal(staleRes.signals["PKN-VLF"]?.stage, "TESTING");
    assert.equal(fetchCalls, 3);

    // Panggilan berikutnya (+6 menit) tetap mencoba fetch lagi karena expiresAt tidak diperpanjang
    const retryRes = await fetchGacorRopSignals({
      now: t0 + 40_000 + 6 * 60_000,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response("error", { status: 503 });
      },
    });
    assert.equal(retryRes.available, true);
    assert.equal(fetchCalls, 4);

    // Jika env belum terkonfigurasi, jangan layani stale cache
    delete process.env.GACOR_BASE_URL;
    const unconfiguredRes = await fetchGacorRopSignals({ now: t0 + 40_000 + 7 * 60_000 });
    assert.equal(unconfiguredRes.available, false);
    assert.deepEqual(unconfiguredRes.signals, {});
    process.env.GACOR_BASE_URL = "https://gacor.example.com";

    // Gagal setelah > 30 menit -> fallback ke kosong (NON_ADS)
    const expiredRes = await fetchGacorRopSignals({
      now: t0 + 40_000 + 31 * 60_000,
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error("timeout");
      },
    });
    assert.equal(expiredRes.available, false);
    assert.deepEqual(expiredRes.signals, {});
    assert.equal(fetchCalls, 5);

    // Panggilan paralel: Request A sukses lebih dulu sementara Request B gagal belakangan
    // harus tetap menyimpan cache A dan membuat B fallback ke cache A (bukan kosong)
    clearGacorSignalsCache();
    let resolveFail!: (res: Response) => void;
    const failPromise = new Promise<Response>((resolve) => {
      resolveFail = resolve;
    });
    const reqA = fetchGacorRopSignals({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            asOfDate: "2026-12-01",
            signals: { "PKN-VLF": makeSignal({ parentSku: "PKN-VLF", stage: "WINNING" }) },
          }),
          { status: 200 },
        ),
    });
    const reqB = fetchGacorRopSignals({
      fetchImpl: () => failPromise,
    });
    const resA = await reqA;
    resolveFail(new Response("error", { status: 503 }));
    const resB = await reqB;
    assert.equal(resA.available, true);
    assert.equal(resB.available, true);
    assert.equal(resB.signals["PKN-VLF"]?.stage, "WINNING");
  } finally {
    clearGacorSignalsCache();
    if (prevUrl === undefined) delete process.env.GACOR_BASE_URL;
    else process.env.GACOR_BASE_URL = prevUrl;
    if (prevToken === undefined) delete process.env.GACOR_ROP_SIGNALS_TOKEN;
    else process.env.GACOR_ROP_SIGNALS_TOKEN = prevToken;
  }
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

test("pendingOrderQty mengurangi stok efektif pada Evergreen dan Pending-Only menutup defisit persis", () => {
  const evergreenResult = computeProductRopV4(
    makeInput({
      sku: "RMT-BOS-2-L",
      totalStock: 0,
      poActiveQty: 20,
      pendingOrderQty: 18,
      firstSaleDate: daysBefore(35),
      dailySales30d: Array.from({ length: 30 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 5,
      })),
      gacorSignal: null, // NON_ADS Evergreen: LT 3 + buffer 2 = 5 hari
    }),
    TODAY,
  );

  assert.equal(evergreenResult.ropPolicy, "NON_ADS_EVERGREEN");
  assert.equal(evergreenResult.pendingOrderQty, 18);
  assert.equal(evergreenResult.status, "REORDER");
  // effectiveStock = 0 + 20 - 18 = 2; target = 5 * 5 = 25 -> orderQty = 23
  assert.equal(evergreenResult.orderQty, 23);

  const pendingOnlyResult = computeProductRopV4(
    makeInput({
      sku: "RMT-NEW-1",
      totalStock: 0,
      poActiveQty: 5,
      pendingOrderQty: 8,
      firstSaleDate: daysBefore(6),
      dailySales30d: [{ date: daysBefore(1), quantity: 4 }],
      gacorSignal: null,
    }),
    TODAY,
  );
  assert.equal(pendingOnlyResult.pendingOnly, true);
  assert.equal(pendingOnlyResult.orderQty, 3);
});

test("Stop Restock dan Iklan Mati tetap menyarankan beli pas sejumlah kekurangan pending order", () => {
  // WIRE ON - PUTIH: stok 0, PO 2, antre 3 -> kurang 1 pcs
  const stopDeficit = computeProductRopV4(
    makeInput({
      sku: "RMT-WRO-PTH",
      reorderEnabled: false,
      totalStock: 0,
      poActiveQty: 2,
      pendingOrderQty: 3,
      firstSaleDate: daysBefore(20),
      dailySales30d: [{ date: daysBefore(2), quantity: 4 }],
    }),
    TODAY,
  );
  assert.equal(stopDeficit.status, "REORDER");
  assert.equal(stopDeficit.orderQty, 1);

  // SILK SMOOTH KARATIN: stok 1, PO 12, antre 12 -> sudah cukup (0)
  const stopCovered = computeProductRopV4(
    makeInput({
      sku: "KEC-PKS",
      reorderEnabled: false,
      totalStock: 1,
      poActiveQty: 12,
      pendingOrderQty: 12,
      firstSaleDate: daysBefore(20),
      dailySales30d: [{ date: daysBefore(2), quantity: 4 }],
    }),
    TODAY,
  );
  assert.equal(stopCovered.orderQty, 0);
  assert.notEqual(stopCovered.status, "REORDER");

  // IKLAN_MATI tanpa penjualan 3 hari terakhir tapi ada defisit pending order 4 pcs -> beli 4 pcs
  const iklanMatiDeficit = computeProductRopV4(
    makeInput({
      sku: "KRS-DEAD",
      reorderEnabled: true,
      totalStock: 1,
      poActiveQty: 0,
      pendingOrderQty: 5,
      firstSaleDate: daysBefore(20),
      dailySales30d: [{ date: daysBefore(10), quantity: 5 }],
      gacorSignal: makeSignal({ stage: "IKLAN_MATI" }),
    }),
    TODAY,
  );
  assert.equal(iklanMatiDeficit.status, "REORDER");
  assert.equal(iklanMatiDeficit.orderQty, 4);
});

test("poPendingQty (PENDING_APPROVAL/APPROVED) langsung mengurangi Saran Beli & Iklan Mati nyala kembali saat spendToday > 0", () => {
  const coveredByPendingPo = computeProductRopV4(
    makeInput({
      sku: "KRS-PO",
      totalStock: 0,
      poActiveQty: 0,
      poPendingQty: 10,
      pendingOrderQty: 8,
      firstSaleDate: daysBefore(20),
      dailySales30d: Array.from({ length: 10 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 6,
      })),
      gacorSignal: makeSignal({ stage: "IKLAN_MATI" }),
    }),
    TODAY,
  );
  assert.equal(coveredByPendingPo.orderQty, 0);
  assert.equal(coveredByPendingPo.status, "HEALTHY");

  const autoResumedBySpend = computeProductRopV4(
    makeInput({
      sku: "KRS-WAKE",
      reorderEnabled: false,
      totalStock: 0,
      firstSaleDate: daysBefore(15),
      dailySales30d: [{ date: daysBefore(1), quantity: 12 }],
      gacorSignal: makeSignal({ stage: "IKLAN_MATI", spendToday: 50_000 }),
    }),
    TODAY,
  );
  assert.equal(autoResumedBySpend.stage, "TESTING");
  assert.equal(autoResumedBySpend.reorderEnabled, true);
  assert.equal(autoResumedBySpend.pendingOnly, false);
  assert.ok(autoResumedBySpend.orderQty > 0);

  const liveWakeWinning = computeProductRopV4(
    makeInput({
      sku: "KRS-WIN-WAKE",
      reorderEnabled: false,
      totalStock: 0,
      firstSaleDate: daysBefore(20),
      dailySales30d: Array.from({ length: 15 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 6,
      })),
      gacorSignal: makeSignal({ stage: "WINNING", spendToday: 80_000 }),
    }),
    TODAY,
  );
  assert.equal(liveWakeWinning.stage, "WINNING");
  assert.equal(liveWakeWinning.reorderEnabled, true);
  assert.equal(liveWakeWinning.ropPolicy, "WINNING_SAFE");
  assert.ok(liveWakeWinning.orderQty > 0);
});

test("SKU kemasan (isConsumable) memakai policy CONSUMABLE sejak awal dan mengabaikan sinyal iklan", () => {
  const activeBox = computeProductRopV4(
    makeInput({
      sku: "KDS-KECIL",
      name: "Kardus Kecil",
      isConsumable: true,
      reorderEnabled: true,
      totalStock: 40,
      firstSaleDate: daysBefore(5),
      dailySales30d: Array.from({ length: 5 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 20,
      })),
      gacorSignal: makeSignal({ stage: "IKLAN_MATI", spendToday: 0 }),
    }),
    TODAY,
  );

  assert.equal(activeBox.isConsumable, true);
  assert.equal(activeBox.stage, "NON_ADS");
  assert.equal(activeBox.ropPolicy, "CONSUMABLE");
  assert.equal(activeBox.pendingOnly, false);
  assert.equal(activeBox.gacorSignal, null);
  assert.equal(activeBox.status, "REORDER");
  assert.ok(activeBox.orderQty > 0);

  const stoppedBox = computeProductRopV4(
    makeInput({
      sku: "KDS-STOP",
      name: "Kardus Stop",
      isConsumable: true,
      reorderEnabled: false,
      totalStock: 10,
      firstSaleDate: daysBefore(5),
      dailySales30d: Array.from({ length: 5 }, (_, i) => ({
        date: daysBefore(i + 1),
        quantity: 20,
      })),
    }),
    TODAY,
  );

  assert.equal(stoppedBox.ropPolicy, "STOP_RESTOCK");
  assert.equal(stoppedBox.orderQty, 0);
});
