-- Hapus izin halaman Audit Stok (halaman /audit sudah dihilangkan).
DELETE FROM "RolePermission"
WHERE "permission" = 'page.audit';

UPDATE "User"
SET "allowedFeatures" = array_remove("allowedFeatures", 'audit')
WHERE 'audit' = ANY("allowedFeatures");
