# DECISIONS.md — Stokin (`stockpilotjawani`)

Catatan keputusan arsitektur, produk, dan status terkini di **Stokin** (`stockpilotjawani`).

---

## 1. Keputusan Teknis & Produk

| Keputusan | Alasan | Yang Harus Dipertahankan |
| :--- | :--- | :--- |
| **Cloudflare Workers + OpenNext + Hyperdrive (Menggantikan Vercel)** | Mengatasi batas waktu eksekusi 60 detik Vercel Hobby untuk sync RTS/Scalev/Mengantar lewat 4 Cloudflare Workflows (`15m` per step). | `vercel.json` dan `vercel-runner.ts` hanya peninggalan transisi. Deploy & cron resmi ada di `wrangler.jsonc`. |
| **Per-Request Hyperdrive URL + `max: 1` Pool + Socket Destroy** | OpenNext menyimpan secret cold-start di `process.env` dan `workerd` tidak selalu memicu event `close` pada `stream.end()`. | `currentHyperdriveUrl()` (`pg-pools.ts`) harus selalu dipakai untuk HTTP request; workflow memakai koneksi `own` dengan `$disconnect` di `finally`. |
| **`observability.traces.enabled: false`** | API Mengantar meletakkan `MENGANTAR_API_KEY` langsung di path URL request keluar. | Jangan pernah menyalakan tracing Cloudflare (dijaga unit test `worker-handlers.test.ts`). |
| **Query Datar & Chunk 1000 di Workers** | Payload parameter/pesan Postgres > ~64–124 KB dapat memutus koneksi `pg` di `workerd`. | Gunakan query datar tanpa nested `include` atau `IN (...)` raksasa di `rop`, `calculate-rop`, dan `supplier-performance-load`. |
| **RBAC Berbasis 42 Izin (`RoleDefinition` / `RolePermission`) + SoD** | Menggantikan pengecekan nama peran hardcoded sekaligus mendukung peran baru yang dikelola dari `/settings/roles` dan Bosbot HQ. | `validateRolePolicy` mengunci SoD PO (`approve` vs `create`/`pay`), `warehouse_scope` (termasuk peran bawaan), dan `cost.view` (HPP + supplier). Override `allowedFeatures` dibatasi hanya untuk 8 key peran lama. |
| **Anggota Internal di Bosbot HQ; `GUDANG_LUAR` Eksternal** | Menutup bypass login password lintas domain (`stockpilot.my.id`) dan menyinkronkan anggota dari HQ sambil tetap mendukung mitra gudang eksternal tanpa akun HQ. | Saat `BOSBOT_SSO_SECRET` aktif, password lokal hanya diizinkan untuk `assignableFromHq === false`, dan `PATCH /api/users/[id]` internal hanya mengizinkan ubah `warehouseId`. |
| **ROP v4-D Hybrid + Sinyal Gacor** | Backtest 60 hari produksi menunjukkan pembagi kalender + median lead time aktual (fallback 3h) + status Gacor jauh lebih akurat membedakan SKU `TESTING`/`WINNING`/`WATCH_BONCOS`/`IKLAN_MATI`. | Jika endpoint Gacor tidak tersedia, mesin fallback aman ke `NON_ADS` tanpa memblokir dashboard. |
| **ROP Sadar Pending Order + Tutup Defisit Stop Restock** | Order yang belum memotong stok fisik membuat SKU dengan PO berjalan tampak aman padahal kapasitasnya sudah habis dipesan; SKU Stop Restock juga tetap perlu menutup pesanan yang terlanjur masuk. | `pendingOrderQty` diambil dari run `InputMengantarOrder` aktif terakhir + `OutboundOrder PENDING` (dedup via `resi`). Baris `InputMengantarAllocation AWAITING_PACKING` lama sengaja tidak dipakai karena menyimpan residu riwayat tanpa `OutboundOrder` aktif. |
| **Transfer Stok Tidak Menulis `StockMutation`** | Transfer antar-gudang internal memindahkan posisi `Inventory`, bukan pembelian/penjualan HPP baru. | Jangan ubah kontrak `stock-transfers` untuk menulis `StockMutation`. |
| **Approve PO Langsung ke `ORDERED`** | Mempercepat alur tim: begitu Head Advertiser/Owner menyetujui item di `/approval`, PO siap dibayar Finance tanpa tahap klik kedua. | Enum `APPROVED` tetap ada di schema Prisma untuk kompatibilitas mundur. |
| **Migrasi Expand-First via GitHub Actions** | Deploy Worker dan `prisma migrate deploy` berjalan paralel saat push ke `main`. | Selalu pisahkan PR migrasi schema dari PR kode yang mengandalkannya. |
| **Mutasi Satu Pintu & Non-Negative Permanen** | Agar selisih Stock Opname bisa dilacak akurat ke SKU bermasalah tanpa tercampur input manual/upload massal. | Outflow barang jualan hanya dari Scan Packing (`recordOutflow` selalu mengecek `quantity >= qty`), sementara outflow harian SKU kemasan (`Product.isConsumable = true`) hanya lewat `POST /api/packing-scan/consumables` (menolak SKU jualan, audit `StockMovement`, tetap non-negative). Inflow hanya dari Terima PO + Scan Retur `GOOD`/`DIFFERENT`; Upload Data hanya untuk Shopee (Sales + antrian Scan Packing `PENDING`); Transfer & SO tetap aktif. |
| **PostgreSQL 17 Vultr Singapura + Hyperdrive TLS (`$10/bln` Total Ekosistem)** | Menghilangkan batasan egress Free Plan & overage Supabase dengan infrastruktur flat $5 Vultr (berbagi dengan Gacor) + $5 Cloudflare Workers Paid. | Koneksi eksternal ke Postgres 17 wajib TLS (`hostssl` + `scram-sha-256`) dengan `origin_connection_limit: 25` di Hyperdrive agar aman di VPS 1 GB RAM; backup harian `pg_dump` berjalan ke Cloudflare R2 (`db-backups/stockpilot/`). |
| **Lampiran PO di Cloudflare R2 (`_stokin-po-attachments/`)** | Menghilangkan egress Supabase Storage (PR #86 + migrasi 269 objek lama ke R2 sehingga total 270 objek aktif di R2). | `upload` & `attachment` route membaca/menulis ke `NEXT_INC_CACHE_R2_BUCKET` lebih dulu sebelum fallback Supabase legacy. |
| **Hapus Tabel Pensiun `MengantarOrder` & `MengantarOrderItem` (PR #88)** | Membebaskan ~138 MB penyimpanan DB pasca-cutover penuh ke `InputMengantarOrder`. | Jangan mereferensikan lagi tabel `MengantarOrder*` pada query kesehatan stok atau provisioning. |

---

## 2. Status & Catatan Terbuka

- **Keamanan Endpoint Cron `GET` (Terselesaikan):** Seluruh 3 endpoint cron `GET` (`scalev/sync`, `mengantar/sync`, dan `mengantar/returns/sync`) kini memakai `isCronAuthorized` di `src/lib/server-api-auth.ts` yang fail-closed dan constant-time saat `CRON_SECRET` kosong atau tidak cocok.
- **Upload Shopee Tanpa Mutasi Stok:** `reverseOutflowsInRange` telah dihapus; re-upload Shopee hanya mengganti `DailySales` (`channel: "shopee"`) dan `PendingShopeeOrder` pada periode terkait serta menambahkan resi `Perlu Dikirim` baru ke antrian Scan Packing tanpa pernah memodifikasi `StockMutation` atau `Inventory`.
- **Pengecekan Ledger Enum `UserRole`:** Pastikan migrasi `20261128053500_add_ops_packer_input_roles` dan `20261130203000_rbac_role_catalog` telah sukses di `_prisma_migrations` produksi sebelum menetapkan role baru ke user live (dilindungi otomatis oleh `.github/workflows/prisma-migrate-prod.yml`).
- **Baseline Ukuran File:** Beberapa file legacy masih > 450 baris dan dipantau oleh `scripts/arch-baseline.json` (hanya boleh menyusut saat direfaktor).
