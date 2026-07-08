-- Membuat tabel fitur "Transfer Stok" (antar gudang) secara ADITIF — tidak menyentuh
-- tabel lain. Dipakai sebagai ganti `prisma db push` karena schema production drift
-- (ada BlastCampaign/BlastRecipient di DB yang belum masuk schema.prisma → db push akan
-- men-DROP-nya). Nama type/constraint/index mengikuti konvensi Prisma agar dianggap
-- in-sync oleh db push di masa depan. Idempoten (IF NOT EXISTS / guard duplicate_object).
--
-- PENTING (business rule): transfer TIDAK menyentuh StockMutation — bukan HPP keluar,
-- cuma pindah lokasi. Yang bergerak hanya Inventory per gudang. Lihat komentar model di
-- prisma/schema.prisma.

-- Enum status transfer (guard biar idempoten — CREATE TYPE tidak punya IF NOT EXISTS).
DO $$ BEGIN
  CREATE TYPE "TransferStatus" AS ENUM ('IN_TRANSIT', 'RECEIVED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE TABLE IF NOT EXISTS "StockTransfer" (
  "id"              TEXT NOT NULL,
  "transferNo"      TEXT NOT NULL,
  "fromWarehouseId" TEXT NOT NULL,
  "toWarehouseId"   TEXT NOT NULL,
  "status"          "TransferStatus" NOT NULL DEFAULT 'IN_TRANSIT',
  "note"            TEXT,
  "createdById"     TEXT,
  "receivedById"    TEXT,
  "sentAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "receivedAt"      TIMESTAMP(3),
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "StockTransfer_transferNo_key" ON "StockTransfer"("transferNo");
CREATE INDEX IF NOT EXISTS "StockTransfer_status_idx" ON "StockTransfer"("status");
CREATE INDEX IF NOT EXISTS "StockTransfer_fromWarehouseId_idx" ON "StockTransfer"("fromWarehouseId");
CREATE INDEX IF NOT EXISTS "StockTransfer_toWarehouseId_idx" ON "StockTransfer"("toWarehouseId");
CREATE INDEX IF NOT EXISTS "StockTransfer_createdAt_idx" ON "StockTransfer"("createdAt");

CREATE TABLE IF NOT EXISTS "StockTransferItem" (
  "id"          TEXT NOT NULL,
  "transferId"  TEXT NOT NULL,
  "productId"   TEXT NOT NULL,
  "sentQty"     INTEGER NOT NULL,
  "receivedQty" INTEGER,
  CONSTRAINT "StockTransferItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "StockTransferItem_transferId_idx" ON "StockTransferItem"("transferId");
CREATE INDEX IF NOT EXISTS "StockTransferItem_productId_idx" ON "StockTransferItem"("productId");

-- Foreign keys (guard duplicate_object — ADD CONSTRAINT tidak punya IF NOT EXISTS).
-- Referential action mengikuti default Prisma: relasi wajib = RESTRICT, opsional = SET NULL,
-- item = CASCADE; onUpdate = CASCADE. Sama seperti yang di-generate db push.
DO $$ BEGIN
  ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_fromWarehouseId_fkey"
    FOREIGN KEY ("fromWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_toWarehouseId_fkey"
    FOREIGN KEY ("toWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_receivedById_fkey"
    FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_transferId_fkey"
    FOREIGN KEY ("transferId") REFERENCES "StockTransfer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
  ALTER TABLE "StockTransferItem" ADD CONSTRAINT "StockTransferItem_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
