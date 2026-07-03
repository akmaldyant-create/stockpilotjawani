-- Tambah kolom storeId (referensi ScalevStore.id) ke InputMengantarOrder, supaya
-- barang belum ke-mapping bisa ditandai source="scalev" (bukan "mengantar") saat
-- tokonya requireMapping — biar nongol di tab Scalev di halaman Pemetaan Produk.
-- Aditif, idempoten — jalankan via `prisma db execute` (BUKAN db push, schema
-- production sudah drift, lihat CLAUDE.md/memory).

ALTER TABLE "InputMengantarOrder" ADD COLUMN IF NOT EXISTS "storeId" TEXT;
