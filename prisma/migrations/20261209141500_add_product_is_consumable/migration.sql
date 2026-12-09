-- Expand-first migration: tambah kolom isConsumable pada Product untuk menandai SKU bahan kemasan/habis pakai (mis. kardus).
-- prisma/schema.prisma dan kode pemakai menyusul di PR berikutnya setelah migrasi production selesai.
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "isConsumable" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "Product_isConsumable_idx" ON "Product"("isConsumable");
