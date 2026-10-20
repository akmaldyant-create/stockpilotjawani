-- Scalev variant_unique_id as stable mapping key (itemName remains label/fallback).

ALTER TABLE "UnmappedItem" ADD COLUMN "scalevVariantUniqueId" TEXT;
ALTER TABLE "PendingScalevSale" ADD COLUMN "scalevVariantUniqueId" TEXT;
ALTER TABLE "ScalevMapping" ADD COLUMN "scalevVariantUniqueId" TEXT;

CREATE INDEX "UnmappedItem_scalevVariantUniqueId_idx" ON "UnmappedItem"("scalevVariantUniqueId");
CREATE INDEX "PendingScalevSale_scalevVariantUniqueId_idx" ON "PendingScalevSale"("scalevVariantUniqueId");
CREATE INDEX "ScalevMapping_scalevVariantUniqueId_idx" ON "ScalevMapping"("scalevVariantUniqueId");

-- NULLS DISTINCT (Postgres default): many legacy rows may keep NULL without colliding.
CREATE UNIQUE INDEX "ScalevMapping_scalevVariantUniqueId_productId_key"
  ON "ScalevMapping"("scalevVariantUniqueId", "productId");
