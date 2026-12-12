import assert from "node:assert/strict";
import test from "node:test";
import { detectShopeeDateRange } from "./upload-date-range";

test("detectShopeeDateRange mendeteksi tanggal terawal dan terakhir dari export Shopee", () => {
  const range = detectShopeeDateRange([
    { "Waktu Pesanan Dibuat": "2026-10-15 14:20", "Waktu Pembayaran Dilakukan": "2026-10-15 14:22" },
    { "Waktu Pesanan Dibuat": "2026-10-01 00:05", "Waktu Pembayaran Dilakukan": "2026-10-01 00:06" },
    { "Waktu Pesanan Dibuat": "2026-10-31 23:40", "Waktu Pembayaran Dilakukan": "" },
  ]);

  assert.deepEqual(range, { dateFrom: "2026-10-01", dateTo: "2026-10-31" });
});

test("detectShopeeDateRange fallback ke Waktu Pembayaran Dilakukan dan mengabaikan tanggal tidak valid", () => {
  const range = detectShopeeDateRange([
    { "Waktu Pesanan Dibuat": "", "Waktu Pembayaran Dilakukan": "2026-11-04 08:15" },
    { "Waktu Pesanan Dibuat": "2026-02-30 10:00", "Waktu Pembayaran Dilakukan": "2026-11-02 09:00" },
    { "Waktu Pesanan Dibuat": "-", "Waktu Pembayaran Dilakukan": "" },
  ]);

  assert.deepEqual(range, { dateFrom: "2026-11-02", dateTo: "2026-11-04" });
  assert.equal(detectShopeeDateRange([]), null);
});
