-- Expression indexes to eliminate Nested Loop Anti Join on sidebar-alerts, unmapped-items, and mappingSummary
CREATE INDEX IF NOT EXISTS "ScalevMapping_itemName_lower_btrim_idx"
  ON "ScalevMapping" (lower(btrim("itemName")));

CREATE INDEX IF NOT EXISTS "ScalevMapping_variantId_btrim_idx"
  ON "ScalevMapping" (btrim("scalevVariantUniqueId"))
  WHERE "scalevVariantUniqueId" IS NOT NULL AND btrim("scalevVariantUniqueId") <> '';

CREATE INDEX IF NOT EXISTS "UnmappedItem_itemName_lower_btrim_idx"
  ON "UnmappedItem" (lower(btrim("itemName")))
  WHERE "ignoredAt" IS NULL;

CREATE INDEX IF NOT EXISTS "GudangMapping_gudangSku_lower_btrim_idx"
  ON "GudangMapping" (lower(btrim("gudangSku")));
