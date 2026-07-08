-- Tambah kolom confirmedAt (waktu order dikonfirmasi di Scalev, dari field confirmed_time)
-- ke InputMengantarOrder. Dipakai sebagai kunci prioritas utama saat stok rebutan
-- (order yang dikonfirmasi lebih awal didahulukan). ADITIF & idempotent — AMAN dijalankan
-- berkali-kali, TIDAK men-drop apa pun (lihat catatan bahaya `prisma db push` di project ini).
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3);

-- Index buat urut prioritas / query berbasis tanggal konfirmasi.
CREATE INDEX IF NOT EXISTS "InputMengantarOrder_confirmedAt_idx" ON "InputMengantarOrder"("confirmedAt");
