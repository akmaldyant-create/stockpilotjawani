-- Persist the exact BEXO/KELLY reporting decision approved for order
-- 260811GQYDAIV. BEXO owns revenue attribution; KELLY remains a separate
-- cross-sell whose component HPP still contributes to total COGS.

CREATE TEMPORARY TABLE "_approvedBexoKellyReportingComponents" (
  "itemName" TEXT NOT NULL,
  sku TEXT NOT NULL,
  "reportingParentSku" TEXT NOT NULL,
  "isPrimary" BOOLEAN NOT NULL,
  PRIMARY KEY ("itemName", sku)
) ON COMMIT DROP;

INSERT INTO "_approvedBexoKellyReportingComponents" (
  "itemName", sku, "reportingParentSku", "isPrimary"
) VALUES
  (
    'BEXO LENS Kacamata - Hitam Mengkilap - 60 tahun keatas - REGULER',
    'KCM-BXO-HM-60', 'KCM-BXO', true
  ),
  (
    'BEXO LENS Kacamata - Hitam Mengkilap - 60 tahun keatas - REGULER',
    'KCM-KKT-HITAM', 'KCM-BXO', false
  ),
  (
    'KELLY LENS Kacamata - HITAM - 60 tahun keatas - Reguler',
    'KCM-KYL-HTM-60', 'KCM-KYL', true
  ),
  (
    'KELLY LENS Kacamata - HITAM - 60 tahun keatas - Reguler',
    'KCM-KKT-HITAM', 'KCM-KYL', false
  );

DO $$
DECLARE
  invalid_sku TEXT;
BEGIN
  SELECT approved.sku INTO invalid_sku
  FROM "_approvedBexoKellyReportingComponents" approved
  LEFT JOIN "Product" product
    ON upper(btrim(product.sku)) = approved.sku
  WHERE product.id IS NULL
  LIMIT 1;

  IF invalid_sku IS NOT NULL THEN
    RAISE EXCEPTION 'Approved BEXO/KELLY reporting SKU is missing: %', invalid_sku;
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
  1,
  NULL,
  approved."reportingParentSku",
  approved."isPrimary",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "_approvedBexoKellyReportingComponents" approved
JOIN "Product" product
  ON upper(btrim(product.sku)) = approved.sku
ON CONFLICT ("itemName", "productId") DO UPDATE SET
  "qtyPerOrder" = EXCLUDED."qtyPerOrder",
  "offerSku" = NULL,
  "reportingParentSku" = EXCLUDED."reportingParentSku",
  "isPrimary" = EXCLUDED."isPrimary",
  "updatedAt" = CURRENT_TIMESTAMP;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "_approvedBexoKellyReportingComponents" approved
    LEFT JOIN "Product" product
      ON upper(btrim(product.sku)) = approved.sku
    LEFT JOIN "ScalevMapping" mapping
      ON mapping."itemName" = approved."itemName"
     AND mapping."productId" = product.id
    WHERE product.id IS NULL
       OR mapping.id IS NULL
       OR mapping."qtyPerOrder" <> 1
       OR mapping."offerSku" IS NOT NULL
       OR mapping."reportingParentSku" <> approved."reportingParentSku"
       OR mapping."isPrimary" <> approved."isPrimary"
  ) OR EXISTS (
    SELECT 1
    FROM "ScalevMapping" mapping
    WHERE mapping."itemName" IN (
      SELECT approved."itemName"
      FROM "_approvedBexoKellyReportingComponents" approved
    )
    GROUP BY mapping."itemName"
    HAVING count(*) <> 2
       OR count(*) FILTER (WHERE mapping."isPrimary") <> 1
       OR count(DISTINCT mapping."reportingParentSku") <> 1
  ) THEN
    RAISE EXCEPTION 'Approved BEXO/KELLY reporting mapping did not round-trip';
  END IF;
END $$;
