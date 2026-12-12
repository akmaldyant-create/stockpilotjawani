import assert from "node:assert/strict";
import test from "node:test";
import { normalizeShopeeVariationKey } from "./shopee-kilat";
import { parseShopeeKilatPdfPages, type PdfTextSpan } from "./shopee-kilat-pdf-extract";

function makeRealStyleKilatPage(): PdfTextSpan[] {
  return [
    { str: "SPXID06487310405B", x: 20, y: 413 },
    { str: "SPXID06487310405B", x: 288, y: 230 },
    { str: "Resi: SPXID06487310405", x: 191, y: 385 },
    { str: "B", x: 210, y: 378 },
    { str: "CL-Cache", x: 30, y: 350 },
    { str: "Cakung RDC - Pengiriman Kilat", x: 51, y: 316 },
    { str: "No.Reservasi:261103AASDIJWAUIDWI", x: 13, y: 213 },
    { str: "#", x: 9, y: 158 },
    { str: "Nama Produk", x: 23, y: 158 },
    { str: "SKU", x: 163, y: 158 },
    { str: "Variasi", x: 212, y: 158 },
    { str: "Qty", x: 270, y: 158 },
    { str: "1", x: 9, y: 148 },
    { str: "[TERLARIS] GREY VISION LENS", x: 23, y: 148 },
    { str: "Kacamata Double Fokus", x: 23, y: 141 },
    { str: "KCM-VSL", x: 163, y: 148 },
    { str: "60 tahun", x: 212, y: 148 },
    { str: "lebih,All In", x: 212, y: 141 },
    { str: "Lengkap", x: 212, y: 133 },
    { str: "1", x: 270, y: 148 },
    { str: "Pesan: (261103AASDIJWAUIDWI) (SPXID06487310405B)", x: 8, y: 115 },
    { str: "SPXID06487310405B", x: 17, y: 100 },
  ];
}

test("parseShopeeKilatPdfPages mengekstrak resi, reservasi, SKU, variasi wrap, dan qty dari layout PDF asli", () => {
  const outcome = parseShopeeKilatPdfPages([makeRealStyleKilatPage()]);
  assert.equal(outcome.totalPages, 1);
  assert.equal(outcome.rejectedPages.length, 0);
  assert.equal(outcome.duplicateResis.length, 0);
  assert.equal(outcome.rows.length, 1);
  assert.deepEqual(outcome.rows[0], {
    pageNumber: 1,
    resi: "SPXID06487310405B",
    reservationNo: "261103AASDIJWAUIDWI",
    skuInduk: "KCM-VSL",
    namaVariasi: "60 tahun lebih,All In Lengkap",
    qty: 1,
  });
});

test("parseShopeeKilatPdfPages menolak halaman PDF reguler (bukan Pengiriman Kilat) dan mendeduplikasi resi kembar", () => {
  const regularPage: PdfTextSpan[] = [
    { str: "No.Pesanan: 261009REGULAR01", x: 13, y: 213 },
    { str: "Penerima: Budi Santoso", x: 51, y: 316 },
    { str: "Resi: SPXID06999999999A", x: 191, y: 385 },
  ];

  const page1 = makeRealStyleKilatPage();
  const page2Duplicate = makeRealStyleKilatPage();

  const outcome = parseShopeeKilatPdfPages([page1, regularPage, page2Duplicate]);
  assert.equal(outcome.rows.length, 1);
  assert.equal(outcome.rejectedPages.length, 1);
  assert.equal(outcome.rejectedPages[0]?.pageNumber, 2);
  assert.deepEqual(outcome.duplicateResis, ["SPXID06487310405B"]);
});

test("normalizeShopeeVariationKey menyamakan spasi sekitar koma dan line wrap", () => {
  assert.equal(
    normalizeShopeeVariationKey("KCM-VSL", "60 tahun lebih,All In Lengkap"),
    normalizeShopeeVariationKey(" kcm-vsl ", "60 tahun   lebih, All In Lengkap"),
  );
});
