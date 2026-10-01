-- Tanggal bayar untuk PO baru. Riwayat lama tetap null; lead time pembanding
-- tetap dihitung dari tanggal order sampai diterima.
ALTER TABLE "PurchaseOrder" ADD COLUMN "paidAt" TIMESTAMP(3);

-- Qty rusak yang tidak masuk stok. 0 pada data lama: selisih historis tidak
-- dibedakan dari kurang kirim.
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "damagedQty" INTEGER NOT NULL DEFAULT 0;
