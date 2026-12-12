# HANDOFF.md — Stokin (`stockpilotjawani`)

Catatan estafet cepat untuk sesi kerja baru atau pergantian AI agar langsung nyambung dengan kondisi terbaru `main`.

---

## 1. Status Terkini (`main`)

- **Baseline Aktif:** Next.js 16 + Prisma 6 berjalan di **Cloudflare Workers** (`stockpilot`, `OpenNext` + `Hyperdrive`) terhubung ke **PostgreSQL 17 di VPS Vultr Singapura** (`bosbot-pg-sgp`) + **Cloudflare R2** (`stockpilot-inc-cache-production-apac` & `db-backups`), **Bosbot HQ SSO**, **42-key RBAC**, dan mesin **ROP v4-D Hybrid**.
- **Pencapaian Terbaru di `main`:**
  - **Pemakaian Kemasan (Kardus/Consumable), Pemisahan Mutasi Stok & ROP Consumable (PR #89 + PR #91):** Penanda `Product.isConsumable` di Master Produk, tab **Pemakaian Kemasan** (`/packing-scan/kemasan`, `GET`/`POST /api/packing-scan/consumables`) untuk bulk input harian gudang (terkunci khusus SKU kemasan, batas H-2 WIB, patokan resi ter-scan, non-negative + audit `StockMovement`, akses `packing.scan` + cakupan gudang), pemisahan tab `Produk Jualan` vs `Kemasan / Habis Pakai` di `/mutasi` (`kind`), serta policy ROP `CONSUMABLE` berbasis `StockMutation.outQty` (termasuk Kesehatan Stok & proteksi di `auto-restock-sync`, cache `rop-snapshot-v3.json`).
  - **Migrasi Penuh Postgres & Lampiran PO ke Vultr + Cloudflare R2:** Database produksi `stockpilot` dipindahkan dari Supabase ke PostgreSQL 17 TLS di Vultr Singapura lewat Cloudflare Hyperdrive (`origin_connection_limit: 25`, `sslmode=require`), seluruh **269 lampiran PO lama** disalin ke R2 (`_stokin-po-attachments/`), dan project Supabase lama (`zxwvupdpgiqfkolsdkti`) telah di-**pause** (dipertahankan sebagai cadangan rollback 14 hari).
  - **PR #86, #87, #88 (Optimasi Egress, R2 Backup & Pembersihan Skema):**
    - PR #86: Menambahkan 4 expression index `ScalevMapping`/`OutboundOrderItem`/`PendingScalevSale` + menulis ulang query anti-join `NOT EXISTS` (`unmapped-items`/`sidebar-alerts` + cache L1/R2 60 detik), menyatukan `mappingSummary()` menjadi 1 query SQL, menghapus bacaan `MengantarOrder*` yang sudah pensiun, serta memindahkan upload/unduh lampiran PO utama ke Cloudflare R2 (`_stokin-po-attachments/`).
    - PR #87: Workflow `.github/workflows/db-backup-r2.yml` (jadwal harian `02:30 WIB` ke R2 `db-backups/stockpilot/`, retensi 14 hari).
    - PR #88: Menghapus model dan tabel pensiun `MengantarOrder` & `MengantarOrderItem` (~138 MB dibebaskan).
  - **ROP Sadar Pending Order (`Stok Efektif Bersih`):** Perhitungan `orderQty` dan `DOI` kini memperhitungkan `pendingOrderQty` (antrian aktif `InputMengantarOrder` run terbaru + `OutboundOrder PENDING`, dedup `resi`), tetap menyarankan beli pas menutup defisit pending order untuk SKU `Stop Restock` / `IKLAN_MATI`, menampilkan `-X antre` di Dashboard & tab `Perlu Beli`, serta menginvalidasi `rop-snapshot-v3.json` pada mutasi packing & Input Mengantar.
  - **Panel Detail SKU Dashboard (`SkuDetailDrawer`):** Penambahan kartu highlight **Saran Beli** di posisi teratas drawer (status semantik `Perlu beli` / `Aman` / `Stop restock`) dan grafik garis penjualan harian (`7h` / `14h` / `30h` dengan garis acuan WMA, konsisten dengan `SalesChart`) melalui endpoint on-demand `GET /api/rop/[productId]/daily-sales`.
  - **Optimasi CPU & Memori Workers (Stokin):**
    - `Token User & Direct-PG Fast Path`: cache `loadUserForToken` 30 detik (`src/lib/token-user-cache.ts`, invalidasi pada mutasi user/role/HQ sync) + jalur baca langsung `queryDirectPg()` (`src/lib/cloudflare/direct-pg.ts`) di `auth.ts`, `sidebar-alerts`, `warehouses` (cache 60 detik), `purchase-orders/stats` (`GROUP BY` 1 query), dan `input-mengantar/list` (seleksi kolom ringkas tanpa `lineItems` + memoize kandidat kodepos di `kodepos.ts`), tanpa menyalakan Prisma WASM untuk query baca ringan di Workers.
    - `Edge Scanner & Polling`: tolak cepat probe `.env`/`.git`/`.php` di `fetch-handler.ts`, serta longgarkan auto-refresh `/inventory` ke 3 menit (`180_000` ms).
    - `Input Mengantar`: pemisahan `scope=active` (run aktif saja, skip `reprioritize` ganda bila antrean `stok_kurang` kosong) dan `scope=history` (paginasi server-side 100/halaman + search + fallback terikat di `src/lib/input-mengantar-list.ts`).
    - `Sidebar Alerts`: agregasi 1 query SQL (`$queryRaw`), cache memori + R2 bersama 3 menit dengan invalidasi di mutasi stok/PO/mapping, dan interval poller browser 3 menit dengan throttle `visibilitychange`.
    - `ROP & Session`: cache ROP 10 menit + R2 bersama (`src/domains/rop/rop-cache.ts`), serta `SessionProvider refetchOnWindowFocus={false}` di `src/components/providers.tsx`.
  - **Optimasi Egress Database (`perf/reduce-supabase-egress`):**
    - Hapus double-fetch `/api/rop` di Dashboard, ubah banner `/api/unmapped-items` menjadi `countOnly=true` dengan filter SQL `NOT EXISTS`, dan hapus invalidasi ROP per scan di `packing-scan` (stok efektif ROP tidak berubah saat order `PENDING` di-scan).
    - Pangkas penarikan tabel penuh di `calculateRopV4` (`PERCENTILE_CONT` di Postgres, `SELECT DISTINCT "date"` di `sales-health`, filter `ANY($1::text[])` di `pending-orders`), `mengantar-stock-check`, dan `upload-helpers`, serta tambah cache memori & R2 5 menit di `/api/products/last-suppliers`.
  - **Perapihan UI & Penguatan Backend Input Mengantar:**
    - **UI Stokin Quiet Chrome:** Perbaikan parser SKU berspasi/koma (`parseShortages`) agar pengelompokan SKU di *Masalah Stok* akurat, strip tahap tetap ringkas di kiri dengan keterangan 1 baris, perbaikan fokus baris grup (tanpa kotak hitam), tombol `Buka semua / Tutup semua` dengan kondisi awal tertutup, badge stok semantik pengganti teks merah panjang, toolbar cari + filter status di **Mapping Handler** (`handler-mapping-table.tsx`), serta `PaginationControls`, tab dinamis `Perlu Cek Mengantar`, dan tombol rekonsiliasi manual (`Terkirim` / `Lepas Stok`) di **Riwayat**.
    - **Hardening Backend & Refactor:** Advisory lock `input_mengantar_cycle` untuk seluruh mutasi siklus (`reprioritize`, `fix-gudang`, `restore`, `handler-mappings`, `reconcile`), *dirty-check* di `refillInputMengantarRun` agar baris `stok_kurang` tidak ditulis ulang sia-sia, klaim atomik anti-kirim ganda (`ready` → `sending`) di `input-mengantar-send.ts` + `input-mengantar-send-batch.ts` (`send/route.ts` keluar dari `arch-baseline.json`), sinkronisasi otomatis order `send_uncertain`/`sending` → `sent` saat resi di-scan Packing (`markInputMengantarAllocationPacked`), pencocokan kodepos tanpa spasi + fallback kota/kodepos kecamatan pemekaran (`kodepos.ts` + `pickBestMengantarAddress`), visibilitas `send_uncertain` / `sending`, serta gerbang bersama `input-mengantar-gates.ts`.
  - **Perapihan UI Input Mengantar (Antrian Order, Mapping Handler, Riwayat):** Strip tahap & KPI diringkas dengan lebar proporsional + sorotan Biru Stokin, tombol `Tinjau & Kirim` menyatu di toolbar tabel `32px`, tabel **Siap Input** dipadatkan ke 9 kolom (menampilkan badge COD/Non-COD & Gudang asal tanpa clipping di `1280px`–`1440px`), `bucket-table.tsx` dipecah menjadi modul komponen terpisah hingga keluar dari `arch-baseline.json`, serta saran kodepos & konfirmasi `AlertDialog` diperbaiki.
  - **Penataan Tabel Riwayat Packing & Riwayat Retur:** Penyeragaman tabel 5–6 kolom pola 2 baris dengan `Resi` di paling kiri, skala huruf sesuai `DESIGN.md`, panel detail samping (`Sheet`) untuk bundle/catatan/klaim, serta strip filter cepat status pada Riwayat Retur (`GET /api/returns` kini tetap mengembalikan jumlah `receivedCount`/`pendingCount` akurat saat filter status aktif).
  - **Hardening Cron Retur RTS (`isCronAuthorized`):** `GET /api/mengantar/returns/sync` kini disatukan ke helper `isCronAuthorized` (`src/lib/server-api-auth.ts`) yang fail-closed & constant-time saat `CRON_SECRET` kosong/salah; PR lama #24 telah ditutup (`0 PR` terbuka).
  - **PR #77 (Hyperdrive & Workflow Hardening):** `currentHyperdriveUrl()` (`pg-pools.ts`) memastikan request HTTP selalu memakai `HYPERDRIVE.connectionString`, ditambah `markWorkflowJobFailed` fail-fast fallback ke `DATABASE_URL` saat Hyperdrive gagal.
  - **PR #76 (ROP v4-D + Sinyal Gacor):** Pencocokan sinyal Gacor mendukung prefix SKU multi-segmen terpanjang-ke-terpendek.
  - **PR #71, #73, #75 (RBAC Fase 1a–1c):** Tabel `RoleDefinition` & `RolePermission`, mesin 42 izin (`src/lib/permissions.ts`), masking HPP (`cost.view`), UI `/settings/roles`, dan katalog `GET /api/bosbot/roles` untuk Bosbot HQ.
  - **Pensiun Role Lama & Flow Ganti Password Awal:** Migrasi `20261203033000_retire_legacy_roles_and_migrate_external_warehouses` memensiunkan 4 peran lama (`WAREHOUSE_STAFF`, `PACKER`, `INPUT_STAFF`, `STOCK_VIEWER`), memindahkan akun eksternal Bogor & Depok ke `GUDANG_LUAR`, menonaktifkan akun lama yang tidak dipakai, serta mengarahkan pesan `password_change_required` di `/login` langsung ke modal ganti password Bosbot HQ.
  - **PR #69 & #72:** Workflow `.github/workflows/prisma-migrate-prod.yml` otomatis menjalankan `prisma migrate deploy` saat merge ke `main` menyentuh `prisma/migrations/**` atau `prisma/schema.prisma`.

---

## 2. Sedang Berjalan / Hal Terbuka

- **Sedang Dikerjakan (Branch `feat/shopee-kilat`):**
  - Sistem konsinyasi & mutasi stok **Shopee Kilat**: tabel `ShopeeKilatParcel` & `ShopeeKilatParcelItem` + seed gudang virtual `Shopee Kilat` (migrasi expand-first `20261212140000_add_shopee_kilat_parcels`), tab **PDF Shopee Kilat** di `/upload` (`pdfjs-dist` browser-only + `POST /api/upload/shopee-kilat-pdf`), tab **Shopee Kilat** di `/packing-scan/shopee-kilat` (`GET`/`POST /api/packing-scan/shopee-kilat`) untuk scan kirim & pantau umur titipan 21–30 hari, settlement otomatis di `POST /api/upload/shopee`, dan penanganan retur tak laku / RTS langsung ke Gudang **Depok**. *Catatan deploy:* pastikan PR ini memicu/menjalankan migrasi `20261212140000_add_shopee_kilat_parcels` sebelum kode aktif di Worker.
- **Pekerjaan Terkait Lainnya (Branch terpisah `feat/rbac-unified-hardening`):**
  - Hardening RBAC & SSO menyeluruh: binding `BOSBOT_HQ`, verifikasi sesi HQ S2S (`verifyHqSession`, `revokeHqSession`), penutupan login password untuk peran internal (khusus mitra eksternal `assignableFromHq: false` seperti `GUDANG_LUAR`), sinkronisasi roster anggota HQ (`syncStokinUsersFromHq`) + kunci edit internal ke `warehouseId`, serta penutupan seluruh celah audit (`inventory`, `stock-mutations`, `purchase-orders`, `products`, `sync-jobs`, `validateRolePolicy`).
- **Status Infrastruktur & Migrasi:** Runtime dan database produksi aktif 100% di **Cloudflare Workers + R2 + VPS Vultr Singapura (PostgreSQL 17 TLS)**. Project Supabase lama (`zxwvupdpgiqfkolsdkti`) berstatus **PAUSED** sebagai cadangan rollback 14 hari (bila tidak ada gangguan hingga akhir masa rollback, dapat dibiarkan paused atau dihapus manual).
- **Cabang & Pekerjaan Lokal Sebelumnya:** Pekerjaan lokal dari cabang `feat/stokin-rbac-roles` sudah diamankan di `git stash` dengan nama `backup-before-docs-standardize-2026-12-02` (file duplikat iCloud lokal `* 2.*` tetap dibiarkan untracked di working tree — jangan di-stage).
- **Batasan / Item Terbuka (lihat [docs/DECISIONS.md](docs/DECISIONS.md)):**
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
