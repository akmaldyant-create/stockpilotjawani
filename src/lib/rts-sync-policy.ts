// Dulu ini window createdAt harian (API Mengantar memfilter dateRange by createdAt,
// bukan tanggal jadi RTS). Sync harian sekarang menarik category=rts tanpa dateRange.
// Konstanta tetap diekspor supaya import lama tidak putus; jangan dipakai untuk
// memotong backfill. Gate bikin PendingReturn baru ada di CREATE_MAX_RTS_AGE_DAYS.
export const RTS_RANGE_DAYS = 30;

/**
 * PendingReturn yang belum di-scan tidak boleh dihapus hanya karena absen dari
 * list category=rts (order masuk arsip atau keluar dari window createdAt).
 * Auto-delete massal dimatikan. Argumen dipertahankan agar pemanggil lama tetap cocok.
 */
export function shouldDeleteMissingReturns(fetchComplete: boolean, isBackfill: boolean): boolean {
  // Kedua argumen tetap ada supaya pemanggil lama tidak pecah. Nilainya tidak
  // mengubah hasil: cleanup massal dimatikan di semua mode.
  void fetchComplete;
  void isBackfill;
  return false;
}
