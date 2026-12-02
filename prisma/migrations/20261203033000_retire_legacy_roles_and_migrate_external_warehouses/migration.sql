-- Pensiunkan 4 peran lama (WAREHOUSE_STAFF, PACKER, INPUT_STAFF, STOCK_VIEWER),
-- migrasikan akun gudang eksternal Bogor & Depok ke GUDANG_LUAR,
-- dan nonaktifkan akun legacy yang sudah tidak dipakai.

UPDATE "User"
SET
  "role" = 'STOCK_VIEWER',
  "roleKey" = 'GUDANG_LUAR',
  "allowedFeatures" = ARRAY[]::text[],
  "isActive" = true
WHERE lower(trim("email")) IN (
  'bogor@stockpilot.my.id',
  'depok@stockpilot.my.id'
);

UPDATE "User"
SET "isActive" = false
WHERE lower(trim("email")) IN (
  'kediri@stockpilot.my.id',
  'advertiser@stockpilot.my.id',
  'finance@stockpilot.my.id',
  'viewerstok@stockpilot.my.id',
  'alvinoputrakrsm@gmail.com'
);

UPDATE "RoleDefinition"
SET
  "active" = false,
  "assignableFromHq" = false,
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" IN ('WAREHOUSE_STAFF', 'PACKER', 'INPUT_STAFF', 'STOCK_VIEWER');
