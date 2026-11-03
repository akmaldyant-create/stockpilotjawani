// Window createdAt yang ditarik dari Mengantar. API hanya bisa filter dateRange
// berdasarkan createdAt (bukan tanggal jadi RTS). Sync Scan Retur dibatasi retur
// 30 hari terakhir — ubah lewat konstanta ini saja.
export const RTS_RANGE_DAYS = 30;

/** Retur yang tidak ada di hasil fetch hanya boleh dihapus kalau tarikan lengkap dan bukan backfill. */
export function shouldDeleteMissingReturns(fetchComplete: boolean, isBackfill: boolean): boolean {
  return fetchComplete && !isBackfill;
}
