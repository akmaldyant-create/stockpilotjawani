-- Rollback migrasi additive SyncJob (20261125203000_add_sync_job).
-- Urutan: index, tabel, lalu enum. Aman dijalankan ulang (IF EXISTS).
-- Jangan jalankan di produksi kecuali rollback yang disetujui.

DROP INDEX IF EXISTS "SyncJob_kind_status_idx";
DROP TABLE IF EXISTS "SyncJob";
DROP TYPE IF EXISTS "SyncJobKind";
DROP TYPE IF EXISTS "SyncJobStatus";
DROP TYPE IF EXISTS "SyncJobTrigger";
