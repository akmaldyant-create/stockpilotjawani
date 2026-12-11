import assert from "node:assert/strict";
import test from "node:test";
import {
  buildConsumableUsageRef,
  parseConsumableUsageDateFromRef,
  parseWibDateString,
  todayWibDateStr,
  validateConsumableUsageItems,
  validateWriteDateWindow,
  type ConsumableProductGuard,
} from "./consumable-usage";

test("todayWibDateStr dan parseWibDateString menghitung batas hari WIB ke UTC dengan tepat", () => {
  // 2026-12-09 20:00 UTC = 2026-12-10 03:00 WIB
  const now = new Date("2026-12-09T20:00:00Z");
  assert.equal(todayWibDateStr(now), "2026-12-10");

  const parsed = parseWibDateString("2026-12-10", now);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.startUtc.toISOString(), "2026-12-09T17:00:00.000Z");
  assert.equal(parsed.value.endUtcExclusive.toISOString(), "2026-12-10T17:00:00.000Z");
});

test("parseWibDateString menolak format salah dan tanggal kalender tidak valid", () => {
  assert.equal(parseWibDateString("2026/12/09").ok, false);
  assert.equal(parseWibDateString("2026-02-30").ok, false);
});

test("validateWriteDateWindow mengizinkan hari ini sampai H-2 dan menolak H-3 maupun besok", () => {
  const now = new Date("2026-12-09T10:00:00+07:00");
  assert.equal(validateWriteDateWindow("2026-12-09", now).ok, true);
  assert.equal(validateWriteDateWindow("2026-12-08", now).ok, true);
  assert.equal(validateWriteDateWindow("2026-12-07", now).ok, true);

  assert.equal(validateWriteDateWindow("2026-12-06", now).ok, false);
  assert.equal(validateWriteDateWindow("2026-12-10", now).ok, false);
});

test("buildConsumableUsageRef dan parseConsumableUsageDateFromRef melakukan round-trip tanggal", () => {
  const ref = buildConsumableUsageRef("2026-12-09");
  assert.equal(ref, "CONSUMABLE_USAGE:2026-12-09");
  assert.equal(parseConsumableUsageDateFromRef(ref), "2026-12-09");
  assert.equal(parseConsumableUsageDateFromRef("OTHER:2026-12-09"), null);
});

test("validateConsumableUsageItems menolak barang jualan, nonaktif, dan qty tidak valid serta menggabungkan duplikat", () => {
  const products = new Map<string, ConsumableProductGuard>([
    ["p-box", { id: "p-box", sku: "KDS-01", name: "Kardus Kecil", isActive: true, isConsumable: true }],
    ["p-sell", { id: "p-sell", sku: "KCM-01", name: "Kacamata Anak", isActive: true, isConsumable: false }],
    ["p-off", { id: "p-off", sku: "KDS-OLD", name: "Kardus Lama", isActive: false, isConsumable: true }],
  ]);

  const rejectSellable = validateConsumableUsageItems([{ productId: "p-sell", quantity: 5 }], products);
  assert.equal(rejectSellable.ok, false);
  if (!rejectSellable.ok) {
    assert.match(rejectSellable.error, /bukan bahan kemasan/i);
  }

  const rejectInactive = validateConsumableUsageItems([{ productId: "p-off", quantity: 5 }], products);
  assert.equal(rejectInactive.ok, false);

  const rejectZero = validateConsumableUsageItems([{ productId: "p-box", quantity: 0 }], products);
  assert.equal(rejectZero.ok, false);

  const rejectFloat = validateConsumableUsageItems([{ productId: "p-box", quantity: 1.5 }], products);
  assert.equal(rejectFloat.ok, false);

  const valid = validateConsumableUsageItems(
    [
      { productId: "p-box", quantity: 10 },
      { productId: "p-box", quantity: 5 },
    ],
    products,
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.items, [
      { productId: "p-box", sku: "KDS-01", name: "Kardus Kecil", quantity: 15 },
    ]);
  }
});
