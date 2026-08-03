import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { comparePriority, classifyOrdersForSendDetailed, type OrderForStockCheck } from "../src/lib/mengantar-stock-check";
import { finalizeBucket, hasPendingNotes } from "../src/lib/mengantar-prioritize";
import { canonicalMengantarOrigin } from "../src/lib/stock-mutation";

function order(overrides: Partial<OrderForStockCheck> & Pick<OrderForStockCheck, "scalevOrderId">): OrderForStockCheck {
  return {
    scalevOrderId: overrides.scalevOrderId,
    orderId: overrides.orderId ?? overrides.scalevOrderId,
    origin: overrides.origin ?? "Kediri",
    goodsDesc: overrides.goodsDesc ?? "Produk A",
    quantity: overrides.quantity ?? 1,
    lineItems: overrides.lineItems ?? [{ name: "Produk A", qty: 1 }],
    storeId: overrides.storeId ?? null,
    confirmedAt: overrides.confirmedAt ?? new Date("2026-08-03T01:00:00.000Z"),
    paymentMethod: overrides.paymentMethod ?? "cod",
    receiverScoreRate: overrides.receiverScoreRate ?? null,
  };
}

async function testStockAllocation(): Promise<void> {
  const fakePrisma = {
    scalevMapping: {
      findMany: async () => [{ itemName: "Produk A", qtyPerOrder: 1, product: { id: "product-a", sku: "SKU-A" } }],
    },
    warehouse: {
      findMany: async () => [{ id: "warehouse-kediri", name: "Kediri", isActive: true }],
    },
    inventory: {
      findMany: async () => [{ productId: "product-a", warehouseId: "warehouse-kediri", quantity: 3 }],
    },
  } as unknown as PrismaClient;

  const orders = [
    order({ scalevOrderId: "score-6", receiverScoreRate: 6, confirmedAt: new Date("2026-08-03T00:01:00.000Z") }),
    order({ scalevOrderId: "score-9", receiverScoreRate: 9, confirmedAt: new Date("2026-08-03T00:04:00.000Z") }),
    order({ scalevOrderId: "score-7", receiverScoreRate: 7, confirmedAt: new Date("2026-08-03T00:03:00.000Z") }),
    order({ scalevOrderId: "score-8", receiverScoreRate: 8, confirmedAt: new Date("2026-08-03T00:02:00.000Z") }),
  ];

  const result = await classifyOrdersForSendDetailed(fakePrisma, orders);
  assert.equal(result.classification.get("score-9")?.status, "proceed");
  assert.equal(result.classification.get("score-8")?.status, "proceed");
  assert.equal(result.classification.get("score-7")?.status, "proceed");
  assert.equal(result.classification.get("score-6")?.status, "stok_kurang");
  assert.deepEqual([...result.contendedOrderIds].sort(), orders.map((x) => x.scalevOrderId).sort());
}

function testPriority(): void {
  const olderNonCod = order({ scalevOrderId: "older", paymentMethod: "transfer", confirmedAt: new Date("2026-08-01T23:00:00.000Z") });
  const newerCod = order({ scalevOrderId: "newer", paymentMethod: "cod", confirmedAt: new Date("2026-08-02T23:00:00.000Z") });
  assert.ok(comparePriority(olderNonCod, newerCod) < 0, "tanggal WIB lebih lama harus menang sebelum aturan COD");

  const sameDayNonCod = order({ scalevOrderId: "non-cod", paymentMethod: "transfer" });
  const sameDayCod = order({ scalevOrderId: "cod", paymentMethod: "cod" });
  assert.ok(comparePriority(sameDayCod, sameDayNonCod) < 0, "COD harus menang pada tanggal WIB yang sama");

  const nonCodEarlier = order({ scalevOrderId: "non-cod-earlier", paymentMethod: "transfer", receiverScoreRate: 2, confirmedAt: new Date("2026-08-03T00:01:00.000Z") });
  const nonCodLater = order({ scalevOrderId: "non-cod-later", paymentMethod: "transfer", receiverScoreRate: 10, confirmedAt: new Date("2026-08-03T00:02:00.000Z") });
  assert.ok(comparePriority(nonCodEarlier, nonCodLater) < 0, "skor penerima non-COD hanya untuk tampilan dan tidak boleh mengubah prioritas stok");
}

function testGateSequence(): void {
  const stockIssue = {
    status: "stok_kurang" as const,
    reason: "unmapped_item" as const,
    note: "belum dipetakan",
    unmappedNames: ["Produk A"],
  };
  assert.equal(finalizeBucket(stockIssue, { valid: true, suggestion: null, note: null, validCodes: [] }, false).bucket, "stok_kurang");
  assert.equal(finalizeBucket({ status: "proceed" }, { valid: false, suggestion: "64100", note: "salah", validCodes: ["64100"] }, false).bucket, "bad_kodepos");
  assert.equal(finalizeBucket({ status: "proceed" }, { valid: true, suggestion: null, note: null, validCodes: [] }, true).bucket, "needs_review");
  assert.equal(finalizeBucket({ status: "proceed" }, { valid: true, suggestion: null, note: null, validCodes: [] }, false).bucket, "ready");

  assert.equal(hasPendingNotes("Tolong cek alamat", null), true);
  assert.equal(hasPendingNotes("Tolong cek alamat", "Tolong cek alamat"), false);
  assert.equal(hasPendingNotes("Notes berubah", "Notes lama"), true);
  assert.equal(hasPendingNotes("   ", null), false);
}

function testCanonicalMengantarOrigin(): void {
  assert.equal(canonicalMengantarOrigin("Depok"), "HAVANA STORE (DEPOK)");
  assert.equal(canonicalMengantarOrigin("HAVANA STORE (DEPOK)"), "HAVANA STORE (DEPOK)");
  assert.equal(canonicalMengantarOrigin("Bogor"), "HAVANA STORE (BOGOR)");
  assert.equal(canonicalMengantarOrigin(null), null);
}

async function main(): Promise<void> {
  testPriority();
  testGateSequence();
  testCanonicalMengantarOrigin();
  await testStockAllocation();
  console.log("Input Mengantar gate tests: OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
