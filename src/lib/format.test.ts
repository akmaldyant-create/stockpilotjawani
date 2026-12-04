import assert from "node:assert/strict";
import test from "node:test";
import { formatRpCompact, formatRpCurrency } from "./format";

test("formatRpCompact memformat nol, ratusan, ribuan, jutaan, dan miliaran secara ringkas", () => {
  assert.equal(formatRpCompact(0), "0");
  assert.equal(formatRpCompact(Number.NaN), "0");
  assert.equal(formatRpCompact(750), "750");
  assert.equal(formatRpCompact(10_000), "10rb");
  assert.equal(formatRpCompact(542_300), "542rb");
  assert.equal(formatRpCompact(999_600), "1jt");
  assert.equal(formatRpCompact(2_000_000), "2jt");
  assert.equal(formatRpCompact(2_700_000), "2,7jt");
  assert.equal(formatRpCompact(3_771_131), "3,8jt");
  assert.equal(formatRpCompact(1_250_000_000), "1,3M");
});

test("formatRpCompact menangani nominal negatif tanpa -0", () => {
  assert.equal(formatRpCompact(-0), "0");
  assert.equal(formatRpCompact(-0.2), "0");
  assert.equal(formatRpCompact(-542_000), "-542rb");
  assert.equal(formatRpCompact(-2_237_795), "-2,2jt");
});

test("formatRpCurrency meletakkan tanda minus sebelum Rp", () => {
  assert.equal(formatRpCurrency(2_700_000, true), "Rp 2,7jt");
  assert.equal(formatRpCurrency(-542_000, true), "-Rp 542rb");
  assert.equal(formatRpCurrency(-542_000, false), "-Rp 542.000");
});
