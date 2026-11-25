import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeResiForIlike,
  isReturnAtWarehouse,
  normalizeResi,
  summarizeSkippedPodCodes,
  warehouseForKnownResi,
} from "./rts-courier-rules";

test("resi scanner dibersihkan dari kutip dan diseragamkan huruf besar", () => {
  assert.equal(normalizeResi("'SPXID0590123456 "), "SPXID0590123456");
  assert.equal(normalizeResi("''3572062600305702"), "3572062600305702");
  assert.equal(normalizeResi("  ab12  "), "AB12");
});

test("kurir yang sudah diverifikasi lolos hanya pada kode sampai gudang", () => {
  assert.equal(isReturnAtWarehouse({ courier: "JT", pod_code: "402", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "SiCepat", pod_code: "RETURN TO SHIPPER", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "iDexpress", pod_code: "Return POD Scan", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "Ninja", pod_code: "Returned to Sender", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "JNE", pod_code: "R10", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "lion", pod_code: "POD", status: "RTS" }), true);
});

test("status transit dan POD non-RTS ditolak", () => {
  assert.equal(isReturnAtWarehouse({ courier: "JNE", pod_code: "CR1", status: "RTS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "JNE", pod_code: "R09", status: "RTS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "JT", pod_code: "401", status: "DELIVERY RETURN" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "lion", pod_code: "POD", status: "DELIVERED" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "SiCepat", pod_code: "POD", status: "DELIVERED" }), false);
});

test("ringkasan skip memuat top-N dan tetap menyimpan spx serta Sap", () => {
  const orders = [
    ...Array.from({ length: 5 }, () => ({ courier: "JNE", pod_code: "CR1", status: "active" })),
    ...Array.from({ length: 3 }, () => ({ courier: "JT", pod_code: "401", status: "DELIVERY RETURN" })),
    ...Array.from({ length: 2 }, () => ({ courier: "  ", pod_code: "", status: undefined })),
    { courier: "spx", pod_code: "RTS", status: "RTS" },
    { courier: "Sap", pod_code: "POD", status: "RTS" },
    { courier: "JNE", pod_code: "R09", status: "RTS" },
  ];
  const summary = summarizeSkippedPodCodes(orders, 2);
  assert.deepEqual(summary.buckets.slice(0, 2), [
    { courier: "JNE", podCode: "CR1", status: "active", count: 5 },
    { courier: "JT", podCode: "401", status: "DELIVERY RETURN", count: 3 },
  ]);
  assert.deepEqual(
    summary.buckets.filter((bucket) => bucket.courier.toLowerCase() === "spx" || bucket.courier.toLowerCase() === "sap"),
    [
      { courier: "Sap", podCode: "POD", status: "RTS", count: 1 },
      { courier: "spx", podCode: "RTS", status: "RTS", count: 1 },
    ],
  );
  assert.equal(summary.truncated, 2);
  assert.equal(summary.buckets.some((bucket) => bucket.courier === "(none)"), false);
});

test("ringkasan skip tetap menyimpan SPX huruf besar di luar top-N", () => {
  const summary = summarizeSkippedPodCodes([
    ...Array.from({ length: 3 }, () => ({ courier: "JNE", pod_code: "CR1", status: "active" })),
    { courier: "SPX", pod_code: "4001", status: "DELIVERED" },
  ], 1);
  assert.deepEqual(summary.buckets, [
    { courier: "JNE", podCode: "CR1", status: "active", count: 3 },
    { courier: "SPX", podCode: "4001", status: "DELIVERED", count: 1 },
  ]);
  assert.equal(summary.truncated, 0);
});

test("pola ILIKE di resi tidak ikut terbuka", () => {
  assert.equal(escapeResiForIlike("SPX%ID_1\\A"), "SPX\\%ID\\_1\\\\A");
  assert.equal(escapeResiForIlike("SPXID1"), "SPXID1");
});

test("PendingReturn yang ketemu mengunci gudang dan channel", () => {
  assert.deepEqual(
    warehouseForKnownResi("wh-bogor", "shopee", { warehouseId: "wh-kediri", channel: "mengantar" }),
    { warehouseId: "wh-kediri", channel: "mengantar" },
  );
  assert.deepEqual(
    warehouseForKnownResi("wh-bogor", "shopee", null),
    { warehouseId: "wh-bogor", channel: "shopee" },
  );
});

test("spx lolos hanya pada pod 6003 dan status RTS", () => {
  assert.equal(isReturnAtWarehouse({ courier: "spx", pod_code: "6003", status: "RTS" }), true);
  assert.equal(isReturnAtWarehouse({ courier: "spx", pod_code: "4001", status: "DELIVERED" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "spx", pod_code: "6001", status: "RETURN IN PROGRESS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "spx", pod_code: "6003", status: "ON TRANSIT" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "spx", pod_code: "RTS", status: "RTS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "SPX", pod_code: "6003", status: "RTS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "Sap", pod_code: "6003", status: "RTS" }), false);
  assert.equal(isReturnAtWarehouse({ courier: "sap", pod_code: "6003", status: "RTS" }), false);
});
