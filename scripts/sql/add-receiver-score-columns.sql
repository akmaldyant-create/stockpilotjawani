-- Tambah kolom cache skor penerima (Mengantar getReceiverScoreByNumberUser) ke
-- InputMengantarOrder. Aditif, idempoten — jalankan via `prisma db execute`
-- (BUKAN db push, schema production sudah drift, lihat CLAUDE.md/memory).

ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "receiverScoreRate" DOUBLE PRECISION;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "receiverScoreTotal" INTEGER;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "receiverScoreRts" INTEGER;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "receiverScoreUndelivered" INTEGER;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "receiverScoreCheckedAt" TIMESTAMP(3);
