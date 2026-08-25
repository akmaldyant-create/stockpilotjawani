import assert from "node:assert/strict";
import test from "node:test";
import {
  parseAdsReportingAsOf,
  resolveAdsReportingCostAsOf,
  type AdsReportingAsOf,
  type AdsReportingCostEvidenceRow,
} from "./ads-reporting-costs";

function asOf(value: string): AdsReportingAsOf {
  const parsed = parseAdsReportingAsOf(value);
  assert.ok(parsed);
  return parsed;
}

function evidence(input: Omit<Partial<AdsReportingCostEvidenceRow>, "effectiveAt"> & {
  purchaseOrderItemId: string;
  effectiveAt: string;
  price: number;
  qty: number;
}): AdsReportingCostEvidenceRow {
  return {
    productId: "product-1",
    purchaseOrderId: input.purchaseOrderId ?? `po-${input.purchaseOrderItemId}`,
    purchaseOrderItemId: input.purchaseOrderItemId,
    status: input.status ?? "RECEIVED",
    effectiveAt: new Date(input.effectiveAt),
    price: input.price,
    qty: input.qty,
  };
}

function resolve(input: {
  asOf?: string;
  manualHpp?: number | null;
  initialHpp?: number | null;
  receivedRows?: AdsReportingCostEvidenceRow[];
  committedRows?: AdsReportingCostEvidenceRow[];
}) {
  return resolveAdsReportingCostAsOf({
    productId: "product-1",
    sku: "kcm-bxo-cm-3040",
    asOf: asOf(input.asOf ?? "2026-08-10"),
    manualHpp: input.manualHpp ?? null,
    initialHpp: input.initialHpp ?? null,
    receivedRows: input.receivedRows ?? [],
    committedRows: input.committedRows ?? [],
  });
}

test("memvalidasi asOf sebagai tanggal kalender kanonik dan cutoff akhir hari WIB", () => {
  assert.equal(parseAdsReportingAsOf("2026-02-29"), null);
  assert.equal(parseAdsReportingAsOf("2026-02-30"), null);
  assert.equal(parseAdsReportingAsOf("2026-13-01"), null);
  assert.equal(parseAdsReportingAsOf("2026-8-05"), null);
  assert.equal(parseAdsReportingAsOf("2026-08-05T00:00:00Z"), null);
  assert.equal(parseAdsReportingAsOf(""), null);

  const leapDay = parseAdsReportingAsOf("2028-02-29");
  assert.ok(leapDay);
  assert.equal(leapDay.value, "2028-02-29");
  assert.equal(leapDay.endExclusive.toISOString(), "2028-02-29T17:00:00.000Z");
});

test("received as-of mengalahkan manual-current dan memakai weighted HPP sampai akhir hari WIB", () => {
  const rows = [
    evidence({
      purchaseOrderItemId: "a",
      effectiveAt: "2026-08-09T16:59:59.000Z",
      price: 100,
      qty: 2,
    }),
    evidence({
      purchaseOrderItemId: "b",
      effectiveAt: "2026-08-10T16:59:59.999Z",
      price: 200,
      qty: 3,
    }),
    evidence({
      purchaseOrderItemId: "future",
      effectiveAt: "2026-08-10T17:00:00.000Z",
      price: 300,
      qty: 5,
    }),
  ];

  const result = resolve({ manualHpp: 999, receivedRows: rows });
  assert.equal(result.value, 160);
  assert.equal(result.source, "received");
  assert.equal(result.quality, "reconstructed");
  assert.equal(result.asOf, "2026-08-10");
  assert.match(result.sourceRef, /^stockpilot-cost-v1:received:[a-f0-9]{64}$/);
});

test("sourceRef received deterministik, bebas urutan, dan tidak dipengaruhi receipt setelah cutoff", () => {
  const first = evidence({
    purchaseOrderItemId: "first",
    effectiveAt: "2026-08-09T10:00:00.000Z",
    price: 100,
    qty: 2,
  });
  const second = evidence({
    purchaseOrderItemId: "second",
    effectiveAt: "2026-08-10T10:00:00.000Z",
    price: 200,
    qty: 1,
  });
  const future = evidence({
    purchaseOrderItemId: "future",
    effectiveAt: "2026-08-11T10:00:00.000Z",
    price: 999,
    qty: 10,
  });

  const ordered = resolve({ receivedRows: [first, second] });
  const reversed = resolve({ receivedRows: [second, first] });
  const withFuture = resolve({ receivedRows: [future, second, first] });
  assert.equal(ordered.sourceRef, reversed.sourceRef);
  assert.equal(ordered.sourceRef, withFuture.sourceRef);
  assert.equal(ordered.value, withFuture.value);

  const corrected = resolve({
    receivedRows: [first, { ...second, price: 201 }],
  });
  assert.notEqual(ordered.sourceRef, corrected.sourceRef);
  assert.notEqual(ordered.value, corrected.value);
});

test("sourceRef membedakan bukti berbeda walau weighted value sama", () => {
  const oneBatch = resolve({
    receivedRows: [evidence({
      purchaseOrderItemId: "single",
      effectiveAt: "2026-08-10T08:00:00.000Z",
      price: 150,
      qty: 2,
    })],
  });
  const twoBatches = resolve({
    receivedRows: [
      evidence({
        purchaseOrderItemId: "low",
        effectiveAt: "2026-08-09T08:00:00.000Z",
        price: 100,
        qty: 1,
      }),
      evidence({
        purchaseOrderItemId: "high",
        effectiveAt: "2026-08-10T08:00:00.000Z",
        price: 200,
        qty: 1,
      }),
    ],
  });

  assert.equal(oneBatch.value, twoBatches.value);
  assert.notEqual(oneBatch.sourceRef, twoBatches.sourceRef);
});

test("manual-current nol tetap valid dan semua fallback bernilai diberi kualitas estimated", () => {
  const manual = resolve({
    manualHpp: 0,
    initialHpp: 999,
    committedRows: [evidence({
      purchaseOrderItemId: "manual-must-win",
      status: "PAID",
      effectiveAt: "2026-08-10T10:00:00.000Z",
      price: 100,
      qty: 1,
    })],
  });
  assert.deepEqual(
    { value: manual.value, source: manual.source, quality: manual.quality },
    { value: 0, source: "manual_current", quality: "estimated" },
  );

  const committed = resolve({
    committedRows: [
      evidence({
        purchaseOrderItemId: "committed-a",
        status: "PAID",
        effectiveAt: "2026-08-09T10:00:00.000Z",
        price: 80,
        qty: 1,
      }),
      evidence({
        purchaseOrderItemId: "committed-b",
        status: "ORDERED",
        effectiveAt: "2026-08-10T10:00:00.000Z",
        price: 100,
        qty: 3,
      }),
      evidence({
        purchaseOrderItemId: "committed-future",
        status: "APPROVED",
        effectiveAt: "2026-08-10T17:00:00.000Z",
        price: 1_000,
        qty: 99,
      }),
    ],
  });
  assert.equal(committed.value, 95);
  assert.equal(committed.source, "committed");
  assert.equal(committed.quality, "estimated");

  const initial = resolve({ initialHpp: 0 });
  assert.deepEqual(
    { value: initial.value, source: initial.source, quality: initial.quality },
    { value: 0, source: "initial", quality: "estimated" },
  );
});

test("receipt/committed invalid atau nonpositive tidak menurunkan biaya secara diam-diam", () => {
  const result = resolve({
    initialHpp: 50,
    receivedRows: [
      evidence({
        purchaseOrderItemId: "valid",
        effectiveAt: "2026-08-10T09:00:00.000Z",
        price: 100,
        qty: 1,
      }),
      evidence({
        purchaseOrderItemId: "negative",
        effectiveAt: "2026-08-10T10:00:00.000Z",
        price: 100,
        qty: -1,
      }),
    ],
    committedRows: [evidence({
      purchaseOrderItemId: "zero",
      status: "PAID",
      effectiveAt: "2026-08-10T10:00:00.000Z",
      price: 100,
      qty: 0,
    })],
  });
  assert.equal(result.value, 50);
  assert.equal(result.source, "initial");
  assert.equal(result.quality, "estimated");

  const zeroPrice = resolve({
    initialHpp: 50,
    receivedRows: [
      evidence({
        purchaseOrderItemId: "valid-price",
        effectiveAt: "2026-08-10T09:00:00.000Z",
        price: 100,
        qty: 1,
      }),
      evidence({
        purchaseOrderItemId: "missing-price",
        effectiveAt: "2026-08-10T10:00:00.000Z",
        price: 0,
        qty: 1,
      }),
    ],
  });
  assert.equal(zeroPrice.value, 50);
  assert.equal(zeroPrice.source, "initial");
  assert.equal(zeroPrice.quality, "estimated");
});

test("qty nol diabaikan sebagai non-contributor tanpa menggugurkan receipt valid", () => {
  const valid = evidence({
    purchaseOrderItemId: "valid",
    effectiveAt: "2026-08-10T09:00:00.000Z",
    price: 100,
    qty: 1,
  });
  const zero = evidence({
    purchaseOrderItemId: "not-received",
    effectiveAt: "2026-08-10T10:00:00.000Z",
    price: 999,
    qty: 0,
  });

  const validOnly = resolve({ receivedRows: [valid] });
  const withZero = resolve({ receivedRows: [zero, valid] });
  assert.equal(withZero.value, 100);
  assert.equal(withZero.source, "received");
  assert.equal(withZero.quality, "reconstructed");
  assert.equal(withZero.sourceRef, validOnly.sourceRef);

  const allZero = resolve({
    initialHpp: 50,
    receivedRows: [zero],
    committedRows: [{ ...zero, status: "PAID" }],
  });
  assert.equal(allZero.value, 50);
  assert.equal(allZero.source, "initial");
  assert.equal(allZero.quality, "estimated");
});

test("cost yang benar-benar tidak diketahui tetap null dengan bukti missing deterministik", () => {
  const first = resolve({});
  const second = resolve({});
  assert.equal(first.value, null);
  assert.equal(first.source, "missing");
  assert.equal(first.quality, "missing");
  assert.equal(first.sourceRef, second.sourceRef);
  assert.equal(
    first.sourceRef,
    "stockpilot-cost-v1:missing:21507142e98036b256bd6371ec564d5181925a1e59cc771844fed584db477796",
  );
});

test("asOf ikut mengikat sourceRef agar snapshot tanggal berbeda tidak tertukar", () => {
  const row = evidence({
    purchaseOrderItemId: "same",
    effectiveAt: "2026-08-09T10:00:00.000Z",
    price: 100,
    qty: 1,
  });
  const dayOne = resolve({ asOf: "2026-08-10", receivedRows: [row] });
  const dayTwo = resolve({ asOf: "2026-08-11", receivedRows: [row] });
  assert.equal(dayOne.value, dayTwo.value);
  assert.notEqual(dayOne.sourceRef, dayTwo.sourceRef);
});
