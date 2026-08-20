-- HPP awal dan parent SKU eksplisit untuk produk baru dari JDM ADS.
ALTER TABLE "Product"
  ADD COLUMN "initialHpp" DOUBLE PRECISION,
  ADD COLUMN "parentSku" TEXT,
  ADD COLUMN "sourceSystem" TEXT,
  ADD COLUMN "sourceExternalId" TEXT;

CREATE INDEX "Product_parentSku_idx" ON "Product"("parentSku");
CREATE UNIQUE INDEX "Product_sourceSystem_sourceExternalId_key"
  ON "Product"("sourceSystem", "sourceExternalId");

-- Mapping lama tetap valid (kolom baru nullable). Mapping baru menyimpan
-- offer Scalev, parent reporting, dan satu komponen utama secara eksplisit.
ALTER TABLE "ScalevMapping"
  ADD COLUMN "offerSku" TEXT,
  ADD COLUMN "reportingParentSku" TEXT,
  ADD COLUMN "isPrimary" BOOLEAN NOT NULL DEFAULT false;

DROP INDEX IF EXISTS "ScalevMapping_itemName_key";
CREATE UNIQUE INDEX IF NOT EXISTS "ScalevMapping_itemName_productId_key"
  ON "ScalevMapping"("itemName", "productId");
CREATE UNIQUE INDEX "ScalevMapping_offerSku_productId_key"
  ON "ScalevMapping"("offerSku", "productId");
CREATE INDEX "ScalevMapping_offerSku_idx" ON "ScalevMapping"("offerSku");
CREATE INDEX "ScalevMapping_reportingParentSku_idx"
  ON "ScalevMapping"("reportingParentSku");

-- Maksimal satu komponen utama untuk setiap offer. Legacy rows dengan offerSku
-- null tidak ikut constraint ini.
CREATE UNIQUE INDEX "ScalevMapping_one_primary_per_offer_key"
  ON "ScalevMapping"("offerSku")
  WHERE "isPrimary" = true AND "offerSku" IS NOT NULL;

CREATE TABLE "JdmProvisioningAttempt" (
  "id" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "sourceSystem" TEXT NOT NULL,
  "sourceProductId" TEXT NOT NULL,
  "sourceTestId" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "response" JSONB,
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JdmProvisioningAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "JdmProvisioningAttempt_idempotencyKey_key"
  ON "JdmProvisioningAttempt"("idempotencyKey");
CREATE INDEX "JdmProvisioningAttempt_sourceSystem_sourceProductId_idx"
  ON "JdmProvisioningAttempt"("sourceSystem", "sourceProductId");
CREATE INDEX "JdmProvisioningAttempt_status_idx"
  ON "JdmProvisioningAttempt"("status");
