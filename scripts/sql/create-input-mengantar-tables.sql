-- Membuat tabel fitur "Input Mengantar" secara ADITIF (tidak menyentuh tabel lain).
-- Dipakai sebagai ganti `prisma db push` karena schema production drift
-- (ada BlastCampaign/BlastRecipient di DB yang belum masuk schema.prisma → db push
-- akan men-DROP-nya). Nama constraint/index mengikuti konvensi Prisma agar dianggap
-- in-sync oleh db push di masa depan. Idempoten (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS "KodeposRef" (
  "id"        TEXT NOT NULL,
  "province"  TEXT NOT NULL,
  "city"      TEXT NOT NULL,
  "kecamatan" TEXT NOT NULL,
  "kelurahan" TEXT NOT NULL,
  "kodepos"   TEXT NOT NULL,
  "cityKey"   TEXT NOT NULL,
  "kecKey"    TEXT NOT NULL,
  CONSTRAINT "KodeposRef_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "KodeposRef_cityKey_kecKey_idx" ON "KodeposRef"("cityKey", "kecKey");
CREATE INDEX IF NOT EXISTS "KodeposRef_kecKey_idx" ON "KodeposRef"("kecKey");
CREATE INDEX IF NOT EXISTS "KodeposRef_kodepos_idx" ON "KodeposRef"("kodepos");

CREATE TABLE IF NOT EXISTS "InputMengantarOrder" (
  "id"               TEXT NOT NULL,
  "scalevOrderId"    INTEGER NOT NULL,
  "orderId"          TEXT NOT NULL,
  "bucket"           TEXT NOT NULL,
  "receiverName"     TEXT,
  "receiverPhone"    TEXT,
  "address"          TEXT,
  "province"         TEXT,
  "city"             TEXT,
  "kecamatan"        TEXT,
  "postalCode"       TEXT,
  "notes"            TEXT,
  "courier"          TEXT,
  "courierService"   TEXT,
  "origin"           TEXT,
  "weight"           INTEGER,
  "quantity"         INTEGER,
  "goodsDesc"        TEXT,
  "codAmount"        INTEGER NOT NULL DEFAULT 0,
  "paymentMethod"    TEXT,
  "destinationCode"  TEXT,
  "suggestedKodepos" TEXT,
  "validationNote"   TEXT,
  "resi"             TEXT,
  "sentAt"           TIMESTAMP(3),
  "sendError"        TEXT,
  "pulledAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InputMengantarOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "InputMengantarOrder_scalevOrderId_key" ON "InputMengantarOrder"("scalevOrderId");
CREATE INDEX IF NOT EXISTS "InputMengantarOrder_bucket_idx" ON "InputMengantarOrder"("bucket");
CREATE INDEX IF NOT EXISTS "InputMengantarOrder_pulledAt_idx" ON "InputMengantarOrder"("pulledAt");
