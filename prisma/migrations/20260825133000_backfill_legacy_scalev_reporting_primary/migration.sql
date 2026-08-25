-- Preserve the exact reporting-primary decisions approved for the 13 closing
-- orders under review. Fulfillment components and quantities remain unchanged.

CREATE TEMPORARY TABLE "_approvedScalevReportingComponents" (
  "itemName" TEXT NOT NULL,
  sku TEXT NOT NULL,
  "qtyPerOrder" INTEGER NOT NULL,
  "reportingParentSku" TEXT NOT NULL,
  "isPrimary" BOOLEAN NOT NULL,
  PRIMARY KEY ("itemName", sku)
) ON COMMIT DROP;

INSERT INTO "_approvedScalevReportingComponents" (
  "itemName", sku, "qtyPerOrder", "reportingParentSku", "isPrimary"
) VALUES
  ('CARLINK Sambungan Audio', 'ELT-CLK', 1, 'ELT-CLK', true),
  ('KIDSET AGUSTUSAN Jersey - KEMERDEKAAN SALUR - XXL', 'FSN-KDA-KMDS-XXL', 1, 'FSN-KDA', true),
  ('ARKA LENS Kacamata - 60 tahun keatas - REGULER', 'KCM-AAL-60', 1, 'KCM-AAL', true),
  ('ARKA LENS Kacamata - 60 tahun keatas - REGULER', 'KCM-KKT-HITAM', 1, 'KCM-AAL', false),
  ('DILON LENS Kacamata - Cokelat - 51-60 tahun - ALL IN', 'KCM-DNL-CKL-5160', 1, 'KCM-DNL', true),
  ('DILON LENS Kacamata - Cokelat - 51-60 tahun - ALL IN', 'KCM-LKA', 1, 'KCM-DNL', false),
  ('DILON LENS Kacamata - Cokelat - 51-60 tahun - ALL IN', 'KCM-SPC', 1, 'KCM-DNL', false),
  ('CONTOURA Stick 2in1 - Lightskin - Beli 1', 'KCN-CNT-LIGHTSKIN', 1, 'KCN-CNT', true),
  ('CONTOURA Stick 2in1 - Lightskin - Beli 2', 'KCN-CNT-LIGHTSKIN', 2, 'KCN-CNT', true),
  ('DILON LENS Kacamata - Merah/Transparan - 41-50 tahun - ALL IN', 'KCM-DNL-MRH-4150', 1, 'KCM-DNL', true),
  ('DILON LENS Kacamata - Merah/Transparan - 41-50 tahun - ALL IN', 'KCM-LKA', 1, 'KCM-DNL', false),
  ('DILON LENS Kacamata - Merah/Transparan - 41-50 tahun - ALL IN', 'KCM-SPC', 1, 'KCM-DNL', false),
  ('DILON LENS Kacamata - Ungu - 51-60 tahun - ALL IN', 'KCM-DNL-UGN-5160', 1, 'KCM-DNL', true),
  ('DILON LENS Kacamata - Ungu - 51-60 tahun - ALL IN', 'KCM-LKA', 1, 'KCM-DNL', false),
  ('DILON LENS Kacamata - Ungu - 51-60 tahun - ALL IN', 'KCM-SPC', 1, 'KCM-DNL', false),
  ('DILON LENS Kacamata - Merah/Transparan - 60 tahun keatas - ALL IN', 'KCM-DNL-MRH-6170', 1, 'KCM-DNL', true),
  ('DILON LENS Kacamata - Merah/Transparan - 60 tahun keatas - ALL IN', 'KCM-LKA', 1, 'KCM-DNL', false),
  ('DILON LENS Kacamata - Merah/Transparan - 60 tahun keatas - ALL IN', 'KCM-SPC', 1, 'KCM-DNL', false),
  ('MIYO LENS Kacamata - Hitam - 41-50 tahun - REGULER', 'KCM-MIL-HTM-4150', 1, 'KCM-MIL', true),
  ('MIYO LENS Kacamata - Hitam - 41-50 tahun - REGULER', 'KCM-KKT-HITAM', 1, 'KCM-MIL', false),
  ('ORDO CARINA Organizer - CREAM', 'OTM-ODC-CRM', 1, 'OTM-ODC', true);

DO $$
DECLARE
  invalid_sku TEXT;
BEGIN
  SELECT approved.sku INTO invalid_sku
  FROM "_approvedScalevReportingComponents" approved
  LEFT JOIN "Product" product
    ON upper(btrim(product.sku)) = approved.sku
  WHERE product.id IS NULL
  LIMIT 1;

  IF invalid_sku IS NOT NULL THEN
    RAISE EXCEPTION 'Approved Scalev reporting SKU is missing: %', invalid_sku;
  END IF;
END $$;

INSERT INTO "ScalevMapping" (
  id, "itemName", "productId", "qtyPerOrder", "offerSku",
  "reportingParentSku", "isPrimary", "createdAt", "updatedAt"
)
SELECT
  'ar_' || md5(approved."itemName" || '|' || approved.sku),
  approved."itemName",
  product.id,
  approved."qtyPerOrder",
  NULL,
  approved."reportingParentSku",
  approved."isPrimary",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "_approvedScalevReportingComponents" approved
JOIN "Product" product
  ON upper(btrim(product.sku)) = approved.sku
ON CONFLICT ("itemName", "productId") DO UPDATE SET
  "qtyPerOrder" = EXCLUDED."qtyPerOrder",
  "reportingParentSku" = EXCLUDED."reportingParentSku",
  "isPrimary" = EXCLUDED."isPrimary",
  "updatedAt" = CURRENT_TIMESTAMP;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "_approvedScalevReportingComponents" approved
    LEFT JOIN "Product" product
      ON upper(btrim(product.sku)) = approved.sku
    LEFT JOIN "ScalevMapping" mapping
      ON mapping."itemName" = approved."itemName"
     AND mapping."productId" = product.id
    WHERE product.id IS NULL
       OR mapping.id IS NULL
       OR mapping."qtyPerOrder" <> approved."qtyPerOrder"
       OR mapping."reportingParentSku" <> approved."reportingParentSku"
       OR mapping."isPrimary" <> approved."isPrimary"
  ) OR EXISTS (
    SELECT 1
    FROM "ScalevMapping" mapping
    WHERE mapping."itemName" IN (
      SELECT approved."itemName"
      FROM "_approvedScalevReportingComponents" approved
    )
    GROUP BY mapping."itemName"
    HAVING count(*) <> (
      SELECT count(*)
      FROM "_approvedScalevReportingComponents" expected
      WHERE expected."itemName" = mapping."itemName"
    )
       OR count(*) FILTER (WHERE mapping."isPrimary") <> 1
       OR count(DISTINCT mapping."reportingParentSku") <> 1
  ) THEN
    RAISE EXCEPTION 'Approved Scalev reporting mapping did not round-trip';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "ScalevMapping_one_primary_per_legacy_item_key"
  ON "ScalevMapping"("itemName")
  WHERE "isPrimary" = true AND "offerSku" IS NULL;

ALTER TABLE "ScalevMapping"
  ADD CONSTRAINT "ScalevMapping_primary_requires_parent"
  CHECK (NOT "isPrimary" OR "reportingParentSku" IS NOT NULL)
  NOT VALID;

ALTER TABLE "ScalevMapping"
  VALIDATE CONSTRAINT "ScalevMapping_primary_requires_parent";
