-- ScalevMapping history scope read by jdm-ads.
-- Existing rows stay new-orders-only (applyToHistory = false, applyFrom = null).

ALTER TABLE "ScalevMapping" ADD COLUMN "applyToHistory" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ScalevMapping" ADD COLUMN "applyFrom" DATE;
