-- Tambah kolom untuk fitur cek gudang/stok sebelum kirim ke Mengantar.
-- Aditif, idempoten — jalankan via `prisma db execute` (BUKAN db push, schema
-- production sudah drift, lihat CLAUDE.md/memory).

ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "lineItems" JSONB;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "suggestedWarehouse" TEXT;
ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "needsReviewReason" TEXT;
