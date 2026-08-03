-- Audit marker for the single, explicitly allowlisted historical SO correction.
-- There is intentionally no generic "unlock" flag or endpoint.
ALTER TABLE "StockOpname"
ADD COLUMN "correctionUsedAt" TIMESTAMP(3),
ADD COLUMN "correctionUsedBy" TEXT;
