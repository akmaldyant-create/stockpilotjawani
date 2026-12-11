# RUNBOOK.md — Stokin (`stockpilotjawani`)

Panduan operasional, deployment Cloudflare Workers, migrasi Prisma produksi, jadwal cron, daftar variabel environment, dan penanganan gangguan.

---

## 1. Deployment Cloudflare Workers

- **Target Produksi:** Worker `stockpilot` (`stockpilot.my.id` / `stokin.bosbot.id`), region placement `aws:ap-southeast-1`, `workers_dev: false`, `preview_urls: false`.
- **Database Produksi (`stockpilot`):** PostgreSQL 17.12 di VPS Vultr Singapura (`bosbot-pg-sgp`, TLS `hostssl` + `scram-sha-256` wajib, firewall `ufw` + `fail2ban`), diakses Worker via Cloudflare Hyperdrive (`origin_connection_limit: 25`, `caching.disabled: true`, `sslmode: require`) dan diakses CI/migrasi/backup via `DIRECT_URL`. Project Supabase lama (`zxwvupdpgiqfkolsdkti`) telah di-**pause** (dipertahankan sebagai cadangan rollback 14 hari; lampiran PO lama 269 objek sudah disalin ke R2).
- **Build & Cek Lokal:**
  ```bash
  npm run cf:build     # opennextjs-cloudflare build (JANGAN pakai npm run build untuk Workers)
  npm run cf:dry-run   # wrangler deploy --dry-run
  ```
- **Unggah Versi Produksi:** `npx wrangler versions upload --env production` (atau pipeline deploy Cloudflare Workers Builds pada `main`).
- **Larangan Preview:** Resource `preview` (`stockpilot-preview`, 4 workflow preview, Hyperdrive preview, R2 preview, branch DB `s4-preview`) telah dihapus sejak 30 Nov 2026. **Jangan** menjalankan `wrangler deploy --env preview`.

---

## 2. Migrasi Database Prisma Produksi (`.github/workflows/prisma-migrate-prod.yml`)

- **Pemicu Otomatis:** Push ke `main` yang menyentuh `prisma/migrations/**` atau `prisma/schema.prisma`.
- **Cadangan Manual:** Actions → *Prisma migrate production* → Run workflow pada `main` dengan input konfirmasi `migrate-prod`.
- **Pengaman Otomatis Workflow:**
  1. Menolak ref selain `refs/heads/main`.
  2. Memeriksa baris gagal di `_prisma_migrations` (`finished_at IS NULL AND rolled_back_at IS NULL`) via `psql` 17 sebelum menyentuh DB.
  3. Membuat `pg_dump --schema-only` (menolak bila kosong, memuat data baris, atau bocor connection string) sebagai artefak retensi 7 hari.
  4. Menjalankan `npx --no-install prisma migrate deploy` lalu memverifikasi `prisma migrate status` bersih.
- **Aturan Wajib Expand-First:** Karena deploy Worker dan workflow migrasi berjalan paralel saat merge ke `main`, selalu merge file migrasi SQL dalam PR terpisah **lebih dulu**, tunggu workflow hijau, baru merge kode yang memakai kolom/tabel baru. Jangan pernah memakai `prisma db push` atau `prisma migrate reset` ke produksi.

---

## 3. Jadwal Cron & Workflows (`wrangler.jsonc`)

| Jadwal (UTC / WIB) | Jenis Job | Workflow |
| :--- | :--- | :--- |
| `0 20 * * *` (03:00 WIB) | `SCALEV_SYNC` | `ScalevSyncWorkflow` (sync harian Scalev REST v3) |
| `15 20 * * *` (03:15 WIB) | `MENGANTAR_PICKUP_SYNC` | `MengantarPickupSyncWorkflow` (sync pickup Mengantar 30 hari) |
| `0 0 * * *` (07:00 WIB) | `RTS_SYNC` | `RtsSyncWorkflow` (tarik antrean RTS Mengantar secara bertahap) |
| `0 3,6,11 * * *` (10:00, 13:00, & 18:00 WIB) | Auto Iklan Mati Sync (`runAutoRestockSync`) | Cek `spendToday` Gacor untuk update otomatis status `Iklan Mati` produk Meta Ads 30 hari (melindungi Non-Ads & channel manual 7 hari) |
| Manual UI (`POST /api/input-mengantar/pull`) | `INPUT_MENGANTAR_PULL` | `InputMengantarPullWorkflow` (step timeout 15 menit) |

---

## 4. Environment Variables & Bindings (Nama Saja)

> **Aturan Keras:** Jangan pernah menuliskan nilai secret, token, password, atau connection string ke `.md`, Git, atau log.

### A. Runtime Aplikasi & Prisma
- **Database & Auth:** `DATABASE_URL` (di Workers otomatis diisi dari `HYPERDRIVE.connectionString` per request), `DIRECT_URL` (connection string TLS langsung ke Postgres 17 Vultr untuk `prisma migrate` & backup), `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `BOSBOT_SSO_SECRET`, `BOSBOT_HQ_PUBLIC_URL`, `STOCKPILOT_RUNTIME` (diset `"cloudflare"` oleh Worker), `NODE_ENV`, `VERCEL_ENV`.
- **Integrasi & Storage:** `SCALEV_API_URL`, `SCALEV_API_KEY`, `MENGANTAR_BASE_URL`, `MENGANTAR_API_KEY` *(di path URL — trace Cloudflare wajib tetap mati)*, `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` *(opsional/legacy fallback lampiran PO sebelum R2 penuh)*, `GACOR_BASE_URL`, `GACOR_ROP_SIGNALS_TOKEN`, `HEALTHCHECK_RETURNS_URL` *(perlakukan sebagai secret)*.
- **Sakelar & Token S2S:** `CRON_SECRET`, `INPUT_MENGANTAR_SEND_ENABLED` (`"1"` untuk kirim live), `STOCKPILOT_READONLY_TOKEN`, `STOCKPILOT_JDM_WRITE_TOKEN`, `STOCKPILOT_JDM_WRITE_MODE` (`"live"` untuk tulis).

### B. Wrangler Bindings (`wrangler.jsonc`)
`HYPERDRIVE`, `ASSETS`, `NEXT_INC_CACHE_R2_BUCKET`, `WORKER_SELF_REFERENCE`, `BOSBOT_HQ` (`service: "bosbot-hq"`), `RtsSyncWorkflow`, `InputMengantarPullWorkflow`, `ScalevSyncWorkflow`, `MengantarPickupSyncWorkflow`, `NEXT_CACHE_DO_QUEUE`, `NEXT_TAG_CACHE_DO_SHARDED`.

### C. Khusus CI & Skrip Operasional (di luar runtime `src/`)
GitHub Actions (`prisma-migrate-prod.yml` & `db-backup-r2.yml` pada environment `production`): `secrets.DIRECT_URL`, `secrets.R2_ACCOUNT_ID`, `secrets.R2_ACCESS_KEY_ID`, `secrets.R2_SECRET_ACCESS_KEY`, `secrets.R2_BACKUP_BUCKET`. Skrip lokal/smoke (`scripts/`): `SMOKE_USER`, `SMOKE_PASS`, `SEED_TARGET`, `SEED_PASSWORD`, `SEED_TEST_DATABASE_URL`, `SEED_TEST_DIRECT_URL`, `SCALEV_MCP_URL`, `FONNTE_API_TOKEN`.

### D. Backup Harian Database ke Cloudflare R2 (`.github/workflows/db-backup-r2.yml`)
- **Jadwal:** Otomatis setiap hari pukul `02:30 WIB` (`30 19 * * *` UTC) pada branch `main` + dapat dipicu manual lewat **Actions → Daily DB Backup to R2 → Run workflow**.
- **Isi & Retensi:** `pg_dump` 17 (`--format=custom --compress=9 --no-owner --no-privileges`), diverifikasi memakai `pg_restore --list`, lalu diunggah ke prefix `stockpilot/` pada bucket `R2_BACKUP_BUCKET` dengan retensi 14 hari (minimal 3 arsip terbaru selalu dipertahankan).
- **Restore Darurat:** Unduh arsip `.dump` dari R2 lalu pulihkan dengan `pg_restore --no-owner --no-privileges --dbname="$DIRECT_URL" <file>.dump`.

---

## 5. Penanganan Gangguan Cepat

| Gejala | Penyebab & Langkah Perbaikan |
| :--- | :--- |
| Error koneksi Postgres / pool habis di Worker | Pastikan akses DB di route/workflow memakai helper `src/lib/prisma.ts` (`currentHyperdriveUrl()`); transaksi Workers memakai `maxWait: 3000ms, timeout: 8000ms`. |
| Workflow gagal tapi `SyncJob` tetap stuck `RUNNING` | `markWorkflowJobFailed` (`workflow-run.ts`) otomatis fallback ke `DATABASE_URL` bila Hyperdrive gagal; cek tabel `SyncJob` dan log Cloudflare Workers. |
| User login lewat Bosbot HQ ditolak (`missing_warehouse` / `invalid_role`) | Untuk peran `warehouseScoped` (`WAREHOUSE_STAFF`/`PACKER`), Owner wajib mengisi `warehouseId` di **Pengaturan → Users**; pastikan key role di HQ sesuai `RoleDefinition` aktif. |
| Smoke test regresi sebelum/sesudah rilis | Jalankan `npm run smoke` (mode `--readonly` default memblokir target produksi di `--write`). Lihat `scripts/smoke/README.md`. |
