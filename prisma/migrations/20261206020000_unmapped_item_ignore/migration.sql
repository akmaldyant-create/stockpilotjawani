ALTER TABLE "UnmappedItem" ADD COLUMN IF NOT EXISTS "ignoredAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "UnmappedItem_ignoredAt_idx" ON "UnmappedItem"("ignoredAt");

ALTER TABLE "UnmappedShopeeItem" ADD COLUMN IF NOT EXISTS "ignoredAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "UnmappedShopeeItem_ignoredAt_idx" ON "UnmappedShopeeItem"("ignoredAt");

-- Arsipkan item lama/sampah/tersembunyi (sisakan 2 item Mengantar aktif untuk dicek user)
UPDATE "UnmappedItem"
SET "ignoredAt" = NOW()
WHERE "ignoredAt" IS NULL
  AND "source" = 'scalev'
  AND "storeId" IS NULL
  AND "lastSeen" < '2026-06-01'::timestamp;

UPDATE "UnmappedItem"
SET "ignoredAt" = NOW()
WHERE "ignoredAt" IS NULL
  AND "source" = 'gudang'
  AND "lastSeen" < '2026-06-01'::timestamp;

UPDATE "UnmappedItem"
SET "ignoredAt" = NOW()
WHERE "ignoredAt" IS NULL
  AND "source" = 'mengantar'
  AND "itemName" IN (
    'Jl. Hangjebat RT.001 RW.001 Desa Simpang Padang Kec.Bathin Solapan Kab.Bengkalis Riau 28784',
    '-',
    'Bluboo'
  );

UPDATE "UnmappedShopeeItem"
SET "ignoredAt" = NOW()
WHERE "ignoredAt" IS NULL
  AND "skuInduk" = 'AKS-LMA'
  AND "namaVariasi" = ''
  AND "lastSeen" < '2026-06-01'::timestamp;
