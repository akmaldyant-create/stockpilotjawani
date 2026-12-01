# HANDOFF.md — Stokin (`stockpilotjawani`)

Catatan estafet cepat untuk sesi kerja baru atau pergantian AI agar langsung nyambung dengan kondisi terbaru `main`.

---

## 1. Status Terkini (`main`)

- **Baseline Aktif:** Next.js 16 + Prisma 6 berjalan di **Cloudflare Workers** (`stockpilot`, `OpenNext` + `Hyperdrive` + 4 `Cloudflare Workflows`) dengan **Bosbot HQ SSO**, **42-key RBAC**, dan mesin **ROP v4-D Hybrid**.
- **Pencapaian Terbaru di `main`:**
  - **PR #77 (Hyperdrive & Workflow Hardening):** `currentHyperdriveUrl()` (`pg-pools.ts`) memastikan request HTTP selalu memakai `HYPERDRIVE.connectionString`, ditambah `markWorkflowJobFailed` fail-fast fallback ke `DATABASE_URL` saat Hyperdrive gagal.
  - **PR #76 (ROP v4-D + Sinyal Gacor):** Pencocokan sinyal Gacor mendukung prefix SKU multi-segmen terpanjang-ke-terpendek.
  - **PR #71, #73, #75 (RBAC Fase 1a–1c):** Tabel `RoleDefinition` & `RolePermission`, mesin 42 izin (`src/lib/permissions.ts`), masking HPP (`cost.view`), UI `/settings/roles`, dan katalog `GET /api/bosbot/roles` untuk Bosbot HQ.
  - **PR #69 & #72:** Workflow `.github/workflows/prisma-migrate-prod.yml` otomatis menjalankan `prisma migrate deploy` saat merge ke `main` menyentuh `prisma/migrations/**` atau `prisma/schema.prisma`.

---

## 2. Sedang Berjalan / Hal Terbuka

- **Cabang & Pekerjaan Lokal Sebelumnya (Penting!):**
  - Pekerjaan lokal dari cabang `feat/stokin-rbac-roles` sudah diamankan di `git stash` dengan nama `backup-before-docs-standardize-2026-12-02` (saat ini `HEAD` berada bersih di `main`).
  - Di checkout lokal Mac ini masih terdapat beberapa file duplikat sinkronisasi iCloud (`* 2.ts` / `* 2.sql`) berstatus untracked — **jangan** di-commit ke Git.
- **Batasan / Item Terbuka (lihat [docs/DECISIONS.md](docs/DECISIONS.md)):**
  - Endpoint cron `GET /api/mengantar/returns/sync` masih memakai pengecekan `CRON_SECRET` lokal yang fail-open bila secret kosong (berbeda dengan Scalev/pickup).
  - Pastikan migrasi `20261128053500_add_ops_packer_input_roles` dan `20261130203000_rbac_role_catalog` sudah tercatat sukses di `_prisma_migrations` produksi sebelum menetapkan role baru ke user live.
  - Blok `env.preview` di `wrangler.jsonc` adalah peninggalan lama yang resource Cloudflare-nya sudah dihapus sejak 30 Nov 2026 — jangan jalankan `wrangler deploy --env preview`.

---

## 3. Cara Mulai Sesi Baru (Checklist AI)

1. Baca [AGENTS.md](AGENTS.md) dan `HANDOFF.md` ini terlebih dahulu; ingat aturan **expand-first** untuk setiap perubahan schema Prisma.
2. Cek `git status` dan `git stash list` bila perlu melanjutkan pekerjaan lokal lama.
3. Jalankan verifikasi sebelum & sesudah perubahan:
   ```bash
   npm run check:arch
   npx tsc --noEmit
   npm run lint
   npm test
   ```
4. Jika mengakhiri pekerjaan bertahap, perbarui **Status Terkini** dan **Sedang Berjalan** di file ini sebelum serah terima.
