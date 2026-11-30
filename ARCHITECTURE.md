# Arsitektur StockPilot

Peta repo ini dibuat dari kode yang ada sekarang. Kalau sesuatu tidak ada di repo, bagian itu menulis **tidak ada**.

Ada dua dokumen arsitektur lain yang tetap berlaku untuk hal yang mereka bahas:

- `docs/ARCHITECTURE.md` — batas layer `src/` dan ukuran file. Yang menegakkan aturan itu adalah `scripts/check-arch.mjs` (`npm run check:arch`).
- `docs/migration/cloudflare-setup.md` — catatan setup Cloudflare. Beberapa kalimat di sana sudah ketinggalan dari `wrangler.jsonc` (cron dan status Vercel). Untuk jadwal dan binding, yang dipakai adalah `wrangler.jsonc`.

## 1. Gambaran sistem

Aplikasi adalah Next.js 16 (`package.json`, `next`) yang dijalankan sebagai Cloudflare Worker lewat OpenNext.

| Bagian | Di kode |
| --- | --- |
| Entry Worker | `worker.ts`. `fetch` memanggil `src/lib/cloudflare/fetch-handler.ts`, lalu worker OpenNext yang dihasilkan saat build. Berkas generated itu tidak ada di git. |
| Build OpenNext | `open-next.config.ts`, script `cf:build` di `package.json`. |
| Config Worker | `wrangler.jsonc`. Nama top-level dan production: `stockpilot`. Env `preview`: `stockpilot-preview`. |
| Database | Postgres Supabase lewat binding Hyperdrive `HYPERDRIVE`. `src/lib/cloudflare/fetch-handler.ts` menyalin `HYPERDRIVE.connectionString` ke `DATABASE_URL` dan mengisi `STOCKPILOT_RUNTIME=cloudflare`. Schema Prisma: `prisma/schema.prisma` (`provider = "postgresql"`). |
| Cache | `open-next.config.ts` memasang incremental cache R2, antrean Durable Object, dan tag cache Durable Object. Binding-nya di `wrangler.jsonc`: `NEXT_INC_CACHE_R2_BUCKET`, `NEXT_CACHE_DO_QUEUE` (`DOQueueHandler`), `NEXT_TAG_CACHE_DO_SHARDED`. |
| Workflow | Empat class di `worker.ts`: `RtsSyncWorkflow`, `InputMengantarPullWorkflow`, `ScalevSyncWorkflow`, `MengantarPickupSyncWorkflow`. |
| Cron | `triggers.crons` di top-level dan `env.production`. `env.preview` berisi `crons: []`. |
| Region | `placement.region` = `aws:ap-southeast-1` di top-level, preview, dan production. Komentar di `wrangler.jsonc`: bukan smart placement. |

Cache R2 dan Durable Object dikonfigurasi, tetapi route ROP saat ini tidak memakai ISR. `src/app/api/rop/route.ts` mengekspor `dynamic = "force-dynamic"` dan komentarnya melarang `revalidate` di route terproteksi. Cache 60 detik ROP ada di memori proses: `src/domains/rop/rop-cache.ts` (`CACHE_TTL_MS`). Pencarian `revalidatePath` / `revalidateTag` di `src/` tidak menemukan pemanggilan. Komentar di `open-next.config.ts` yang menyebut `revalidate = 60` dan `revalidatePath` tidak cocok dengan route itu. Tes `src/app/api/rop/route.test.ts` memastikan route tidak mengekspor `revalidate`.

Blok `env.preview` masih ada di `wrangler.jsonc` (nama worker `stockpilot-preview`, cron kosong, class tag cache `DOShardedTagCacheApac` di `worker.ts`, migrasi Durable Object `v2`, bucket `stockpilot-inc-cache-preview-apac`). Top-level dan production tetap `DOShardedTagCache` plus migrasi `v1`, dengan bucket `stockpilot-inc-cache-production-apac`.

Per 30 Nov 2026 resource preview itu sudah dihapus, meskipun blok config-nya tidak: worker `stockpilot-preview`, empat workflow preview, Hyperdrive preview, bucket R2 preview, dan branch Supabase `s4-preview`. Jangan menjalankan `wrangler deploy --env preview`. Perintah itu akan membuat ulang resource yang sudah dihapus.

### Vercel (legacy, masih ada di repo)

`vercel.json` masih ada: `buildCommand` = `npm run build`, `regions` = `sin1`, `crons` = `[]`. Script `build` di `package.json` menjalankan `prisma migrate deploy` hanya bila `VERCEL_ENV=production`. `src/lib/cloudflare/job-runner.ts` memilih `src/lib/jobs/vercel-runner.ts` (`after()` dari paket next/server) ketika runtime bukan Cloudflare Workers. `src/lib/prisma.ts` masih punya jalur klien engine lewat `datasourceUrl` untuk Vercel/Node. `CLAUDE.md` masih menyebut deploy `npx vercel --prod --yes`. Script npm bernama `deploy` tidak ada.

### Cron

Pemetaan jadwal ke jenis job ada di `src/lib/cloudflare/types.ts` (`CRON_TO_KIND`). Handler-nya `src/lib/cloudflare/scheduled.ts`. Scheduled tidak memanggil HTTP. `CRON_TO_PATH` di file yang sama hanya dokumentasi path lama.

| Cron (UTC) | Keterangan di `wrangler.jsonc` | Kind | Workflow | Kerja |
| --- | --- | --- | --- | --- |
| `0 20 * * *` | SCALEV_SYNC, 03:00 WIB | `SCALEV_SYNC` | `ScalevSyncWorkflow` | `claimScalevCron` lalu `syncScalevDay` lewat `src/lib/cloudflare/workflow-run.ts` |
| `15 20 * * *` | MENGANTAR_PICKUP_SYNC, 03:15 WIB | `MENGANTAR_PICKUP_SYNC` | `MengantarPickupSyncWorkflow` | `syncMengantarPickup` di `src/lib/mengantar-pickup-sync.ts` |
| `0 0 * * *` | RTS_SYNC, 07:00 WIB | `RTS_SYNC` | `RtsSyncWorkflow` | chunk `runRtsChunk` di `src/lib/cloudflare/rts-chunk.ts` |

`INPUT_MENGANTAR_PULL` punya workflow, tetapi tidak ada di `CRON_TO_KIND`. Job itu hanya dari permintaan manual (bagian 3).

Di dalam config, `env.preview` tidak punya cron. Komentar `wrangler.jsonc` mengatakan cron preview memakai Hyperdrive branch dan tidak menembak Scalev atau Mengantar. Resource preview yang disebut komentar itu sudah tidak ada (paragraf di atas). Diagram di bawah tidak memuat resource preview.

```mermaid
flowchart TB
  browser[Browser]
  worker["Worker Next.js OpenNext worker.ts"]
  hd[Hyperdrive]
  pg[Supabase Postgres]
  r2[R2 incremental cache]
  doq[DOQueueHandler]
  dot[DOShardedTagCache]
  wfS[ScalevSyncWorkflow]
  wfP[MengantarPickupSyncWorkflow]
  wfR[RtsSyncWorkflow]
  wfI[InputMengantarPullWorkflow]
  cS["Cron 0 20 * * * SCALEV_SYNC"]
  cP["Cron 15 20 * * * MENGANTAR_PICKUP_SYNC"]
  cR["Cron 0 0 * * * RTS_SYNC"]
  legacy["Legacy vercel.json dan vercel-runner"]

  browser --> worker
  worker --> hd --> pg
  worker --> r2
  worker --> doq
  worker --> dot
  worker --> wfI
  cS --> wfS
  cP --> wfP
  cR --> wfR
  wfS --> hd
  wfP --> hd
  wfR --> hd
  wfI --> hd
```

## 2. Struktur folder dan modul utama

```text
worker.ts                 entry Cloudflare
wrangler.jsonc            binding, cron, env Worker
open-next.config.ts       cache R2 + Durable Object
next.config.ts            Next config; init OpenNext hanya saat development
vercel.json               sisa hosting Vercel
prisma/schema.prisma      model
prisma/migrations/        SQL append-only
prisma/seed.ts            seed Prisma
src/app/                  halaman dan route HTTP
src/features/             UI per fitur
src/domains/              sebagian logika server
src/components/           UI bersama
src/lib/                  primitif, auth, mutasi stok, integrasi
src/hooks/                satu hook: use-debounce.ts
src/types/                deklarasi next-auth dan pg
src/proxy.ts              proxy Next.js 16
scripts/                  skrip operasional dan check-arch
scripts/smoke/            smoke test
docs/                     catatan layer dan migrasi Cloudflare
public/                   aset statis, termasuk manifest.json
templates/                berkas xlsx impor
```

Sebagian besar aturan bisnis masih di `src/lib/` dan di route `src/app/api/`, bukan di `src/domains/`. Isi `src/domains/` yang ada: `src/domains/rop/`, `src/domains/products/`, `src/domains/packing/`.

### Halaman

Grup autentikasi: `src/app/(app)/` (butuh sesi) dan `src/app/(auth)/login/page.tsx`. Root: `src/app/page.tsx`.

Halaman aplikasi yang ada: `src/app/(app)/dashboard/page.tsx`, `src/app/(app)/packing-scan/(scan)/page.tsx`, `src/app/(app)/packing-scan/retur/page.tsx`, `src/app/(app)/input-mengantar/page.tsx`, `src/app/(app)/upload/page.tsx`, `src/app/(app)/inventory/page.tsx`, `src/app/(app)/products/page.tsx`, `src/app/(app)/mutasi/page.tsx`, `src/app/(app)/movements/page.tsx`, `src/app/(app)/stock-opname/page.tsx`, `src/app/(app)/transfer-stok/page.tsx`, `src/app/(app)/sales/page.tsx`, `src/app/(app)/pembelian/page.tsx`, `src/app/(app)/approval/page.tsx`, `src/app/(app)/mapping/page.tsx`, `src/app/(app)/settings/scalev-stores/page.tsx`, `src/app/(app)/import/page.tsx`, `src/app/(app)/panduan/page.tsx`, `src/app/(app)/audit/page.tsx`, `src/app/(app)/settings/users/page.tsx`.

### UI fitur dan komponen

`src/features/dashboard/`, `src/features/mapping/`, `src/features/packing-scan/`, `src/features/pembelian/`, `src/features/sales/`, `src/features/sync-job/`.

`src/components/ui/`, `src/components/layout/`, `src/components/products/`, `src/components/packing/`, `src/components/input-mengantar/`.

### `src/lib` yang sering disentuh

- Data: `src/lib/prisma.ts`, `src/lib/stock-mutation.ts`, `src/lib/upload-helpers.ts`, `src/lib/inventory-list.ts`, `src/lib/hpp.ts`.
- Auth: `src/lib/auth.ts`, `src/lib/access.ts`, `src/lib/roles.ts`, `src/lib/features.ts`, `src/lib/route-auth.ts`, `src/lib/server-api-auth.ts`, `src/lib/bosbot-sso.ts`, `src/lib/bosbot-sso-user.ts`.
- Cloudflare: `src/lib/cloudflare/`.
- Antrian job: `src/lib/jobs/`.
- Scalev: `src/lib/scalev-client.ts`, `src/lib/scalev-config.ts`, `src/lib/scalev-sync-run.ts`, `src/lib/scalev-mapping-resolve.ts`.
- Mengantar: `src/lib/mengantar-create.ts`, `src/lib/mengantar-fetch.ts`, `src/lib/mengantar-pickup-sync.ts`, `src/lib/input-mengantar-pull.ts`, `src/lib/rts-sync.ts`, `src/lib/rts-sync-apply.ts`.

Navigasi bersama: `src/lib/nav-items.ts`.

## 3. Alur data utama

Mutasi stok yang dipakai bersama ada di `src/lib/stock-mutation.ts`: `recordOutflow` mengurangi `Inventory` dan menaikkan `StockMutation.outQty`; `recordInflow` kebalikannya. Identitas baris stok di schema adalah `Inventory` unik `(productId, warehouseId)`.

### Purchase order

Model: `PurchaseOrder` dan `PurchaseOrderItem` di `prisma/schema.prisma`. Enum `POStatus`: `PENDING_APPROVAL`, `APPROVED`, `ORDERED`, `PAID`, `RECEIVED`, `CANCELLED`.

| Langkah | Endpoint | Penjaga | Efek yang tertulis di route |
| --- | --- | --- | --- |
| Buat | `POST` `src/app/api/purchase-orders/route.ts` | `canManagePo` di `src/lib/roles.ts` (OWNER atau OPS_ADMIN) | Status awal `PENDING_APPROVAL`. Nomor `PO-YYYYMMDD-XXX`. |
| Setujui | `POST` `src/app/api/purchase-orders/[id]/approve/route.ts` | `canApprovePo` (HEAD_ADVERTISER atau OWNER). Hanya dari `PENDING_APPROVAL`. | Item lolos: `approvalStatus=APPROVED`. Item ditolak dihapus. Kalau ada yang lolos, header menjadi `ORDERED`. Kalau semua ditolak, `CANCELLED`. Komentar di route: alur ini melewati tahap `APPROVED`. |
| Tandai diorder / bayar / terima / batal | `PUT` `src/app/api/purchase-orders/[id]/route.ts` | `PAID` = `canPayPo` (FINANCE atau OWNER). `RECEIVED` = `canReceivePo`. Lainnya = `canManagePo`. | Guard di route: `ORDERED` hanya dari `APPROVED`; `PAID` hanya dari `ORDERED`; `RECEIVED` hanya dari `PAID`; `CANCELLED` ditolak bila sudah `RECEIVED`. |
| Bayar | `PUT` yang sama, `status=PAID` | `canPayPo` | Mengisi `paidAt`. Sumber `wa` wajib sudah punya `paymentProofUrl`. |
| Terima | `PUT` yang sama, `status=RECEIVED` | `canReceivePo` | Wajib ada gudang. Menulis `receivedQty` / `damagedQty`, lalu `recordInflow` per item di transaksi yang sama. |
| Lampiran | `POST` `src/app/api/purchase-orders/[id]/upload/route.ts`, `GET` `src/app/api/purchase-orders/[id]/attachment/route.ts` | `canUploadPoAttachment` di `src/lib/roles.ts` untuk unggah | Objek disimpan lewat `src/lib/supabase.ts` dan `src/lib/po-attachment.ts`, bucket `po-attachments`. |
| Hapus | `DELETE` `src/app/api/purchase-orders/[id]/route.ts` | `isSuperAdmin` (hanya OWNER) | Menghapus baris PO. |

Halaman: `src/app/(app)/pembelian/page.tsx` dan `src/app/(app)/approval/page.tsx`.

Karena approve menulis `ORDERED` langsung, guard `PUT` yang mensyaratkan status sekarang `APPROVED` tidak dilewati oleh PO yang baru disetujui lewat route approve. Enum `APPROVED` tetap ada di schema.

### Stok dan stock opname

- Baca stok: `GET` `src/app/api/inventory/route.ts` lewat `src/lib/inventory-list.ts`. Halaman `src/app/(app)/inventory/page.tsx`.
- Penyesuaian manual: `POST` `src/app/api/inventory/adjust/route.ts`. `canAdjustWarehouse` di `src/lib/access.ts` (OWNER, OPS_ADMIN, atau WAREHOUSE_STAFF di gudangnya). Menulis `Inventory` dan `StockMovement`.
- Gerbang stok: `src/lib/stock-gate.ts` dan `src/app/api/inventory/stock-gate/route.ts`. Hanya nilai persis `off` pada `STOCK_GATE` yang mematikan gerbang.
- Opname buat: `POST` `src/app/api/opname/route.ts` (`canManageOpname`). Model `StockOpname` status `DRAFT` / `COMPLETED`.
- Simpan item: `PUT` `src/app/api/opname/[id]/route.ts`.
- Selesai: `POST` `src/app/api/opname/[id]/complete/route.ts` memakai `src/lib/opname-stock.ts` (`setInventoryQuantities`, `createAdjustmentMovements`, `upsertStockSnapshots`) dalam satu transaksi.
- Koreksi sekali: `POST` `src/app/api/opname/[id]/correct-once/route.ts` dan `src/lib/opname-correction.ts`. Schema punya `correctionUsedAt`.
- Mutasi harian HPP: `src/app/api/stock-mutations/route.ts` dan model `StockMutation` unik `(productId, warehouseId, date)`.
- Jurnal gerakan: `src/app/api/stock-movements/route.ts`, model `StockMovement`, enum `MovementType` (`IN`, `OUT`, `ADJUSTMENT`, `IMPORT`, `SNAPSHOT`).

`STOCK_VIEWER` hanya mendapat fitur `inventory` (`src/lib/features.ts`) dan `src/proxy.ts` menolak `/api/products` untuk role itu.

### Transfer stok

`POST` `src/app/api/stock-transfers/route.ts` membuat `StockTransfer` status `IN_TRANSIT` dan mengurangi stok gudang asal dalam satu transaksi. `PATCH` `src/app/api/stock-transfers/[id]/route.ts` menerima `action=receive` atau `action=cancel`. Terima hanya untuk gudang tujuan, OWNER, atau OPS_ADMIN, dan hanya saat `IN_TRANSIT`.

Komentar di `prisma/schema.prisma` pada enum `TransferStatus`: transfer tidak menulis `StockMutation`. Yang berubah hanya `Inventory` per gudang. Selisih `sentQty` dan `receivedQty` tidak di-write-off otomatis.

Penjaga: `canManageTransfers` (OWNER, OPS_ADMIN, WAREHOUSE_STAFF). Staff hanya melihat transfer yang menyentuh gudangnya. Halaman: `src/app/(app)/transfer-stok/page.tsx`.

### Packing dan scan

`POST` `src/app/api/packing-scan/route.ts` menerima resi, opsional `swaps`, lalu `recordOutflow`. `canScanPacking`: OWNER, OPS_ADMIN, WAREHOUSE_STAFF, PACKER. Stok kurang melempar `InsufficientStockError` dari `src/lib/stock-mutation.ts`. Lookup: `src/app/api/packing-scan/lookup/route.ts`. Halaman: `src/app/(app)/packing-scan/(scan)/page.tsx`.

Scan retur manual: `POST` `src/app/api/returns/route.ts`. Kondisi `GOOD` dan `DIFFERENT` memanggil `recordInflow`. `DAMAGED` hanya log. Kalau resi cocok dengan `PendingReturn`, baris itu dihubungkan ke `ReturnLog`. Halaman: `src/app/(app)/packing-scan/retur/page.tsx`.

### Retur Mengantar (RTS)

`GET` dan `POST` `src/app/api/mengantar/returns/sync/route.ts` memanggil `enqueueRtsSync` di `src/lib/jobs/run-rts-job.ts` (kind `RTS_SYNC`). Cron `0 0 * * *` memulai workflow yang sama lewat `src/lib/cloudflare/scheduled.ts`, tanpa HTTP.

Di Worker, `src/lib/cloudflare/job-runner.ts` tidak menjalankan callback kerja. Ia membuat instance workflow. `runRtsWorkflow` di `src/lib/cloudflare/workflow-run.ts` memotong halaman lewat `runRtsChunk`. Penerapan baris `PendingReturn` ada di `src/lib/rts-sync-apply.ts`. Tarikan API ada di `src/lib/rts-sync.ts` (`RTS_PAGES_PER_CHUNK` 20, `RTS_MAX_PAGES` 2000, `CREATE_MAX_RTS_AGE_DAYS` 30).

`GET` route RTS memakai `isAuthorized` lokal: kalau `CRON_SECRET` kosong, fungsi itu mengembalikan true. `GET` Scalev dan pickup memakai `isCronAuthorized` di `src/lib/jobs/heavy-sync-http.ts`, yang menolak kalau secret kosong.

Setelah sukses dan `fetchComplete`, `src/lib/jobs/run-rts-job.ts` mengambil `HEALTHCHECK_RETURNS_URL` bila terisi. Di jalur Worker, kerja RTS yang benar-benar jalan adalah step workflow (`runRtsChunk`), bukan `executeRtsJob`, karena runner Cloudflare mengabaikan callback.

### Input Mengantar dan pickup sync

Dua alur berbeda.

**Input Mengantar** (tarik order Scalev yang masih in-process, lalu kirim ke Mengantar):

- `POST` `src/app/api/input-mengantar/pull/route.ts` — `canManageInputMengantar` (OWNER, OPS_ADMIN, INPUT_STAFF). Mengantrikan `INPUT_MENGANTAR_PULL`. Workflow memanggil `pullInputMengantar` di `src/lib/input-mengantar-pull.ts` (daftar order Scalev, skor, kode pos, alokasi).
- `POST` `src/app/api/input-mengantar/send/route.ts` — membuat order Mengantar lewat `src/lib/mengantar-create.ts` hanya bila `INPUT_MENGANTAR_SEND_ENABLED` persis `"1"`. Selain itu route memaksa dry-run. Di `wrangler.jsonc`, production dan top-level `"1"`, preview `"0"`.
- Bukan cron. Halaman: `src/app/(app)/input-mengantar/page.tsx`.

**Mengantar pickup sync** (barang keluar / pickup):

- Cron `15 20 * * *`, plus `GET`/`POST` `src/app/api/mengantar/sync/route.ts`.
- `syncMengantarPickup` mengambil order `pending_pickup` 30 hari, lalu `processOutflowOrOutbound` dari `src/lib/upload-helpers.ts`.
- `POST` dijaga `canScanPacking`. `GET` dijaga bearer cron.

Unggah CSV terpisah: `POST` `src/app/api/upload/mengantar/route.ts` (membalik outflow pada rentang tanggal lewat `reverseOutflowsInRange`, lalu memproses baris).

### Scalev sync

- Cron `0 20 * * *` memakai `claimScalevCron` di `src/lib/jobs/scalev-queue.ts` supaya satu tanggal tidak bertumpuk, lalu `ScalevSyncWorkflow`.
- Manual: `POST` `src/app/api/scalev/sync/route.ts` (`canManageMasterData`). `GET` route yang sama hanya untuk bearer cron dan mengembalikan 202 plus `jobId`.
- Kerja: `syncScalevDay` di `src/lib/scalev-sync-run.ts`. Klien HTTP: `src/lib/scalev-client.ts` ke REST v3 (`src/lib/scalev-config.ts`, bearer `SCALEV_API_KEY`). Komentar di client: transport MCP lama tidak dipakai.
- Mapping: `src/app/api/scalev-mapping/route.ts` dan `src/lib/scalev-mapping-resolve.ts`. Model `ScalevMapping` (satu nama/varian Scalev ke banyak produk lewat `qtyPerOrder`).
- Toko: `src/app/api/scalev-stores/route.ts`.
- CSV sales saja: `POST` `src/app/api/upload/scalev/route.ts`. Komentar route: mode selain `sales` ditolak; outflow tidak lewat unggah Scalev.
- Kesehatan tanggal sales: `GET` `src/app/api/scalev/sync-health/route.ts`.

Status job keempat jenis sync disimpan di model `SyncJob` dan dibaca lewat `src/app/api/sync-jobs/route.ts`.

## 4. Skema database

Sumber: `prisma/schema.prisma`. Provider PostgreSQL. `url` = env `DATABASE_URL`, `directUrl` = env `DIRECT_URL`. Lock: `prisma/migrations/migration_lock.toml` (`provider = "postgresql"`).

### Enum `UserRole`

Schema dan kode punya 8 nilai. Sumbernya `prisma/schema.prisma`, `src/lib/roles.ts` (`ALL_USER_ROLES`), dan `src/lib/bosbot-sso.ts` (`VALID_STOKIN_ROLES`): `OWNER`, `OPS_ADMIN`, `WAREHOUSE_STAFF`, `PACKER`, `INPUT_STAFF`, `HEAD_ADVERTISER`, `FINANCE`, `STOCK_VIEWER`. Label UI ada di `ROLE_LABEL` pada `src/lib/roles.ts`.

Postgres produksi, per 30 Nov 2026, hanya punya 5 nilai: `OWNER`, `WAREHOUSE_STAFF`, `HEAD_ADVERTISER`, `FINANCE`, `STOCK_VIEWER`. `OPS_ADMIN`, `PACKER`, dan `INPUT_STAFF` belum ada di database produksi. Migrasi yang menambah ketiganya ada di repo, folder `prisma/migrations/20261128053500_add_ops_packer_input_roles` dan file `prisma/migrations/20261128053500_add_ops_packer_input_roles/migration.sql` (`ALTER TYPE "UserRole" ADD VALUE`), tetapi migrasi itu belum dijalankan di produksi. Menyetel user ke salah satu dari tiga role itu akan error di produksi.

### Model utama dan hubungan

- `User` ke `Warehouse` lewat `warehouseId`. `allowedFeatures` adalah `String[]`. `hashedPassword` dipakai login password. Komentar schema: `plainPassword` legacy, aplikasi tidak menulis kolom itu lagi.
- `Product.sku` unik. Relasi ke inventory, sales, mapping Scalev/Shopee, item PO, opname, transfer, retur.
- `Warehouse` ke inventory, PO, opname, user, transfer dari/ke.
- `Inventory` unik `(productId, warehouseId)`, `quantity` default 0.
- `DailySales` unik `(productId, date, channel)`.
- `StockSnapshot` per produk, gudang, dan tanggal.
- `StockMovement` (jurnal) dan `StockMutation` (agregat harian in/out).
- `PurchaseOrder` ke `Supplier`, `Warehouse`, `User` (`approvedBy`), dan `PurchaseOrderItem` ke `Product`.
- `StockOpname` ke `Warehouse` dan `StockOpnameItem`.
- `OutboundOrder` / `OutboundOrderItem` untuk order keluar yang belum tentu langsung memotong stok saat unggah.
- `ReturnLog` / `ReturnLogItem` dan `PendingReturn` / `PendingReturnItem` (antrean RTS).
- `ScalevMapping`, `ShopeeMapping`, `GudangMapping`.
- `ScalevStore`, `MengantarOrder` / `MengantarOrderItem`.
- `InputMengantarOrder`, `InputMengantarRun`, `InputMengantarAllocation`, `InputMengantarHandlerMapping`.
- `StockTransfer` / `StockTransferItem`.
- `SyncJob` untuk antrian workflow. Enum `SyncJobKind`: `RTS_SYNC`, `INPUT_MENGANTAR_PULL`, `SCALEV_SYNC`, `MENGANTAR_PICKUP_SYNC`.
- `JdmProvisioningAttempt` untuk provisioning produk dari JDM.
- `KodeposRef` untuk validasi kode pos Input Mengantar.

Model lain di file yang sama: `UnmappedItem`, `UnmappedShopeeItem`, `PendingScalevSale`, `PendingShopeeOrder`, `ProductBuyLink`, `Packer`, `MengantarSyncState`.

### Migrasi

File SQL baru ditaruh sebagai folder di `prisma/migrations/`. Jangan mengedit folder yang sudah ada. Perintah yang benar-benar ada di `package.json`:

| Perintah | Isi |
| --- | --- |
| `npm run db:migrate` | `prisma migrate deploy` |
| `postinstall` | `prisma generate` |
| `npm run build` | `prisma migrate deploy` hanya jika `VERCEL_ENV=production`, lalu `next build` |
| field `prisma.seed` | `tsx prisma/seed.ts` |

Script npm untuk membuat file migrasi (`prisma migrate dev`) tidak ada. `npm run cf:build` tidak menjalankan migrate. Seed akun terpisah yang bukan `prisma.seed`: `scripts/seed-finance.ts`, `scripts/seed-head-advertiser.ts`, `scripts/seed-warehouse-staff.ts`, `scripts/seed-preview.ts`. Cara menjalankan migrasi di database production ada di bagian 7, Migrasi production.

## 5. Auth

File `middleware.ts` tidak ada. Next.js 16 memakai `src/proxy.ts` (komentar di file itu dan di `docs/migration/cloudflare-setup.md`: `export const runtime` tidak boleh di proxy).

### SSO Bosbot HQ

Berlaku untuk host `stokin.bosbot.id` karena `isBosbotDomain` di `src/lib/bosbot-sso.ts` menerima `bosbot.id` dan setiap host yang berakhiran `.bosbot.id`. Konstanta `BOSBOT_HQ_URL` menunjuk app Bosbot HQ. `BOSBOT_APP_ID` = `stokin`. Cookie: `bosbot_sso`.

Alur:

1. `src/proxy.ts`, bila `BOSBOT_SSO_SECRET` terisi dan host Bosbot, membaca cookie dan `verifyBosbotSsoToken(..., "stokin")`. Token hilang/tidak valid: halaman diarahkan ke login HQ, API mendapat 401. Payload tanpa akses Stokin: 403 atau redirect `/login?error=forbidden`.
2. `src/app/(auth)/login/page.tsx` memanggil `GET` `src/app/api/auth/bosbot-sso/route.ts`. Kalau status `ok`, `signIn("bosbot-sso")`. Di host Bosbot tanpa cookie, halaman mengarahkan ke HQ. Kalau SSO tidak diaktifkan (secret kosong), halaman menampilkan form password.
3. Provider `bosbot-sso` di `src/lib/auth.ts` memverifikasi cookie yang sama, lalu `resolveBosbotSsoUser` di `src/lib/bosbot-sso-user.ts`. Peran Stokin hanya dari `app_roles.stokin` dan harus persis nilai enum `UserRole`. Kosong atau tidak dikenal ditolak (`invalid_role`). User yang sudah ada dan `isActive=false` ditolak, tanpa diaktifkan lagi dan tanpa menulis role. `WAREHOUSE_STAFF` dan `PACKER` yang sudah ada tanpa `warehouseId` ditolak (`missing_warehouse`) sebelum peran ditulis, berdasarkan peran HQ dan gudang akun yang ada. User lama yang aktif dan perannya berbeda dari HQ hanya memperbarui kolom `role`; nama, gudang, fitur, dan status tidak diubah. Email yang belum ada selalu dibuat sebagai user aktif (`allowedFeatures` kosong, `createdById` null, `warehouseId` null karena klaim tidak membawa gudang). User baru `WAREHOUSE_STAFF` atau `PACKER` tetap dibuat tanpa gudang, lalu login ditolak `missing_warehouse` sampai Owner mengisi gudang. `hashedPassword` adalah bcrypt dari rahasia acak yang tidak disimpan. Bentrok email unik (`P2002`) membaca ulang user lalu memakai aturan akun yang sudah ada.
4. `DELETE` `src/app/api/auth/bosbot-sso/route.ts` menghapus cookie SSO.

SSO membuat user lokal hanya bila email belum ada. Untuk akun yang sudah ada dan aktif, hanya kolom `role` yang diselaraskan dengan HQ. Sesi dianggap basi bila peran sesi berbeda dari peran HQ, peran HQ kosong, atau `WAREHOUSE_STAFF` / `PACKER` tanpa gudang.

### Login password

Provider `credentials` di `src/lib/auth.ts`. Email dicari dengan `findUnique`, password dicek `bcryptjs` `compare` terhadap `hashedPassword`. User tidak aktif ditolak. Halaman form: `src/app/(auth)/login/page.tsx` (`signIn("credentials")`). Route NextAuth: `src/app/api/auth/[...nextauth]/route.ts`. Sesi JWT. Callback `jwt` membaca ulang `User` dari database tiap kali, jadi perubahan role, fitur, dan nonaktif ikut tanpa login ulang.

### Role, fitur, dan `allowedFeatures`

Nama file yang ada: `src/lib/roles.ts` dan `src/lib/features.ts`. Tidak ada file `allowedFeatures.ts`. Kolomnya `User.allowedFeatures`.

`src/lib/features.ts` adalah sumber akses halaman dan prefix API (`FEATURES`, `ROLE_DEFAULT_FEATURES`, `effectiveFeatures`, `canAccessPath`). Komentar di file itu: fitur mengatur halaman dan route; aksi sensitif tetap dicek role di masing-masing route.

`effectiveFeatures`: OWNER selalu semua fitur. `STOCK_VIEWER` selalu hanya `inventory`. Role lain memakai `allowedFeatures` bila array itu tidak kosong, selain itu default role.

`src/lib/roles.ts` memegang predikat aksi: `canViewCost`, `canApprovePo`, `canPayPo`, `canManagePo`, `canReceivePo`, `canScanPacking`, `canManageTransfers`, `canManageOpname`, `canAdjustStock`, `canManageInputMengantar`, `canManageMasterData`, `isWarehouseScopedRole` (WAREHOUSE_STAFF dan PACKER).

Default fitur per role ada di `ROLE_DEFAULT_FEATURES` pada `src/lib/features.ts`. OWNER mendapat semua kunci. OPS_ADMIN mendapat semua kecuali `approval` dan `user-management`. WAREHOUSE_STAFF: packing, inventory, mutasi, opname, transfer, pembelian. PACKER: packing. INPUT_STAFF: input Mengantar dan inventory. HEAD_ADVERTISER: approval, dashboard, inventory, sales. FINANCE: pembelian, dashboard, inventory, mutasi, sales. STOCK_VIEWER: inventory.

### Di mana penegakan server-side terjadi

1. `src/proxy.ts` — sesi JWT (`NEXTAUTH_SECRET`), SSO host Bosbot, `isActive`, lalu `canAccessPath`. Ini lapisan optimistis. Matcher ada di bawah file.
2. Bypass proxy yang sempit di `src/lib/server-api-auth.ts`, dan route tujuan tetap memeriksa token lagi:
   - `STOCKPILOT_READONLY_TOKEN`: hanya `GET /api/products`.
   - `STOCKPILOT_JDM_WRITE_TOKEN`: hanya `POST`/`DELETE` `/api/integrations/jdm/product-provisioning`.
   - `CRON_SECRET`: hanya `GET` pada `/api/mengantar/returns/sync`, `/api/mengantar/sync`, `/api/scalev/sync`.
3. `src/app/(app)/layout.tsx` — `getServerSession`. Tidak ada sesi atau user nonaktif: redirect `/login`.
4. `getAccess` dan `requireApiAccess` di `src/lib/access.ts`. `scopedWarehouseId` dan `canAccessWarehouse` memaksa gudang untuk role gudang.
5. `requireRole` di `src/lib/route-auth.ts` untuk predikat di `src/lib/roles.ts`.
6. Cek tambahan di dalam route (contoh: approve, bayar, terima PO, transfer, opname, packing) setelah `getAccess`.

Menyembunyikan menu di `src/lib/nav-items.ts` bukan otorisasi.

## 6. Integrasi, workflow, cron

### Scalev

REST v3 lewat `src/lib/scalev-client.ts` dan `src/lib/scalev-config.ts`. Dipakai sync harian, tarik Input Mengantar (`listInProcessForInput`), dan sinkron toko. Unggah CSV terpisah di `src/app/api/upload/scalev/route.ts`. Mapping di `src/app/api/scalev-mapping/`.

### Mengantar

- Pickup / outflow: `src/lib/mengantar-pickup-sync.ts`, route `src/app/api/mengantar/sync/route.ts`.
- RTS: `src/lib/rts-sync.ts`, `src/lib/cloudflare/rts-chunk.ts`, route `src/app/api/mengantar/returns/sync/route.ts`.
- Buat order: `src/lib/mengantar-create.ts` dari `src/app/api/input-mengantar/send/route.ts`.
- Kunci diletakkan di path URL (`src/lib/mengantar-create.ts`, `src/lib/mengantar-fetch.ts`, `src/lib/mengantar-pickup-sync.ts`, `src/lib/rts-single-lookup.ts`). Deskripsi cukup: key ada di path URL.

### Lainnya yang ada di kode

- Shopee: unggah `src/app/api/upload/shopee/route.ts`, mapping `src/app/api/shopee-mapping/route.ts`, antrean `PendingShopeeOrder`.
- Gudang (file stok): `src/app/api/upload/gudang/route.ts`, mapping `src/app/api/gudang-mapping/route.ts`.
- Sales harian dan stok unggah: `src/app/api/upload/sales/route.ts`, `src/app/api/upload/stock/route.ts`.
- JDM ADS: `POST`/`DELETE` `src/app/api/integrations/jdm/product-provisioning/route.ts` dan `src/lib/jdm-product-provisioning.ts`. Mode tulis `STOCKPILOT_JDM_WRITE_MODE`: selain persis `live`, kode memakai dry-run. Katalog baca `GET /api/products` dengan view yang dijaga `STOCKPILOT_READONLY_TOKEN` (`src/lib/server-api-auth.ts`).
- Gacor (sinyal ROP, opsional): `src/domains/rop/gacor-signals.ts`. Tanpa `GACOR_BASE_URL` dan `GACOR_ROP_SIGNALS_TOKEN`, perhitungan tetap jalan tanpa sinyal itu.
- Supabase Storage untuk lampiran PO: `src/lib/supabase.ts`. Koneksi database aplikasi tidak lewat supabase-js; database lewat Prisma + Hyperdrive.
- Healthcheck RTS: `HEALTHCHECK_RETURNS_URL` di `src/lib/jobs/run-rts-job.ts` dan `src/lib/cloudflare/rts-chunk.ts`.
- Fonnte: hanya skrip `scripts/mac-sync/rts-sync.ts` (`FONNTE_API_TOKEN`). Bukan jalur aplikasi.
- MCP Scalev: komentar di `src/lib/scalev-client.ts` menyatakan transport MCP tidak dipakai. `SCALEV_MCP_URL` hanya dibaca skrip di `scripts/`, bukan `src/`.

### Webhook

Route webhook tidak ada. Kata webhook hanya muncul sebagai teks di `src/app/(app)/audit/audit-data.ts`, bukan sebagai endpoint.

### Workflow

Didefinisikan di `worker.ts` dan diikat di `wrangler.jsonc`. `src/lib/cloudflare/start-workflow.ts` memanggil `binding.create({ params: { jobId } })`. Gagal membuat instance menandai `SyncJob` gagal.

| Binding | Class | Nama production | Nama preview |
| --- | --- | --- | --- |
| `RtsSyncWorkflow` | `RtsSyncWorkflow` | `stockpilot-rts-sync` | `stockpilot-preview-rts-sync` |
| `InputMengantarPullWorkflow` | `InputMengantarPullWorkflow` | `stockpilot-input-mengantar-pull` | `stockpilot-preview-input-mengantar-pull` |
| `ScalevSyncWorkflow` | `ScalevSyncWorkflow` | `stockpilot-scalev-sync` | `stockpilot-preview-scalev-sync` |
| `MengantarPickupSyncWorkflow` | `MengantarPickupSyncWorkflow` | `stockpilot-mengantar-pickup-sync` | `stockpilot-preview-mengantar-pickup-sync` |

Nama di kolom preview adalah teks yang masih tertulis di `wrangler.jsonc`. Per 30 Nov 2026 keempat workflow preview itu sudah dihapus, bersama worker, Hyperdrive, bucket R2, dan branch Supabase preview (bagian 1).

`stepConfigFor` di `src/lib/cloudflare/workflow-run.ts`: timeout step `15 minutes`. Retry `INPUT_MENGANTAR_PULL` mengikuti `src/lib/jobs/retries.ts`. Tiga kind lain retry limit 0.

### Cron

Hanya tiga jadwal di bagian 1, dan hanya di top-level serta `env.production`. Di dalam config, `env.preview` cron-nya kosong. Tidak ada cron lain di `wrangler.jsonc`. `vercel.json` `crons` kosong.

## 7. Build, tes, deploy, rollback

Script di `package.json`:

| Script | Perintah |
| --- | --- |
| `dev` | `next dev` |
| `build` | migrate hanya bila `VERCEL_ENV=production`, lalu `next build` |
| `start` | `next start` |
| `lint` | `eslint` |
| `check:arch` | `node scripts/check-arch.mjs` |
| `test` | `tsx --test` pada `src/**/*.test.ts` dan `scripts/smoke/**/*.test.ts` |
| `db:migrate` | `prisma migrate deploy` |
| `smoke` | `tsx scripts/smoke/run.ts` |
| `postinstall` | `prisma generate` |
| `cf:build` | `opennextjs-cloudflare build` |
| `cf:dry-run` | `wrangler deploy --dry-run` |

Script npm `deploy` tidak ada.

Env Wrangler yang masih tertulis di `wrangler.jsonc`: top-level (sama dengan production untuk cron, Hyperdrive, workflow, dan vars), `env.preview`, dan `env.production`. Perbedaan di dalam file config: nama worker, `workers_dev`, cron kosong di preview, bucket R2, id Hyperdrive, nama workflow, class tag cache preview, serta vars `INPUT_MENGANTAR_SEND_ENABLED` dan `STOCKPILOT_JDM_WRITE_MODE` (di config, preview mati / dry-run, production nyala / live). `limits.cpu_ms` 300000 di ketiganya.

Blok `env.preview` masih ada di file itu. Per 30 Nov 2026 resource preview sudah dihapus: worker `stockpilot-preview`, empat workflow preview, Hyperdrive preview, bucket R2 preview, dan branch Supabase `s4-preview`. Jangan menjalankan `wrangler deploy --env preview`. Perintah itu akan membuat ulang resource yang sudah dihapus.

`docs/migration/cloudflare-setup.md` menulis urutan yang pernah dipakai:

- Build: `npx opennextjs-cloudflare build` (sama dengan `npm run cf:build`). Jangan memakai `npm run build` untuk Workers, karena script itu bisa menjalankan migrate bila `VERCEL_ENV=production`.
- Cek: `npx wrangler deploy --dry-run` (sama dengan `npm run cf:dry-run`).
- Dokumen itu juga menyebut `npx wrangler deploy --env preview` dan `npx wrangler versions upload --env preview`. Jangan menjalankan perintah preview itu. Resource preview sudah dihapus.
- Production, setelah worker ada: `npx wrangler versions upload --env production`. Bring-up pertama yang tertulis di dokumen itu adalah `npx wrangler deploy --env production`.

Perintah `wrangler rollback` dan `wrangler versions deploy` tidak muncul di repo (pencarian di markdown, json, dan TypeScript). Yang tertulis untuk unggah versi berikutnya adalah `wrangler versions upload`. Dokumen yang sama masih bilang cron kosong sampai cutover dan produksi tetap di Vercel. `wrangler.jsonc` sekarang sudah mengisi tiga cron production. Anggap `wrangler.jsonc` yang benar untuk jadwal.

### Migrasi production

File `.github/workflows/prisma-migrate-prod.yml` menjalankan `prisma migrate deploy` ke database production. Workflow ini jalan pada `push` ke branch `main` bila commit menyentuh `prisma/migrations/**` atau `prisma/schema.prisma`, dan pada `workflow_dispatch` sebagai cadangan manual. Pull request tidak menjalankannya. Push yang tidak menyentuh path itu juga tidak menjalankannya. Migrasi yang sudah ada di `main` tetapi belum diterapkan baru jalan pada push berikutnya yang menyentuh path itu, atau lewat dispatch manual.

Cara pakai:

1. Di GitHub, buka Settings → Environments. Buat environment bernama `production` dan batasi deployment branches ke `main`. Batas branch diatur di Settings, bukan di file workflow. Tanpa batas itu, `workflow_dispatch` menjalankan file workflow dari branch yang dipilih, termasuk salinan yang menghapus syarat di file ini. Paket GitHub owner tidak punya required reviewers. Pengaman workflow ini adalah ref `refs/heads/main`, input `migrate-prod` pada dispatch, dan batas deployment branch environment.
2. Pada environment itu, isi secret `DIRECT_URL` dengan connection string Postgres langsung yang dipakai Prisma sebagai `directUrl`. Jangan menulis nilainya di Git, log, atau dokumen ini. Langkah paling awal job migrate gagal bila secret itu kosong, dengan pesan `DIRECT_URL secret belum diatur di environment production`. Nilai secret tidak dicetak ke log.
3. Push ke `main` pada path di atas menjalankan workflow tanpa input konfirmasi. Job tetap menolak ref selain `refs/heads/main`. Checkout memakai SHA push itu (`github.sha`).
4. Cadangan manual: buka Actions → Prisma migrate production → Run workflow, pilih branch `main`, dan pada input konfirmasi ketik persis `migrate-prod`. Ref selain `refs/heads/main` menggagalkan job sebelum environment production diminta. Checkout pada dispatch di-pin ke `main`.
5. Setelah job selesai, unduh artefak schema (retensi 7 hari) dan baca log verifikasi. Log menampilkan 10 baris terakhir `_prisma_migrations` dan `prisma migrate status`. Status itu harus menyatakan schema sudah mutakhir. Job gagal bila ada migrasi yang gagal atau belum diterapkan.

Aturan migrasi ke depan (expand-first):

- Saat ada push ke `main`, Workers Build (deploy kode) dan workflow migrate jalan paralel. Urutan keduanya tidak dijamin.
- Karena itu migrasi selalu expand-first: migrasi yang dibutuhkan kode masuk PR terpisah dan di-merge lebih dulu. Kode yang memakainya baru di-merge setelah workflow migrasinya sukses.
- Kode harus tetap jalan sebelum maupun sesudah migrasi diterapkan.
- PR yang hanya mengubah `schema.prisma` tanpa folder migrasi baru tetap memicu `migrate deploy`, tapi hasilnya no-op kalau semua migrasi sudah diterapkan.

`prisma/schema.prisma` mendeklarasikan `url = env("DATABASE_URL")` dan `directUrl = env("DIRECT_URL")`. Prisma CLI berhenti jika salah satu variabel itu kosong. Perintah migrate memakai `directUrl`. Workflow mengisi `DIRECT_URL` dan `DATABASE_URL` dari secret environment yang sama, yaitu `DIRECT_URL`. Tidak ada secret GitHub kedua.

Sebelum deploy, workflow memasang `postgresql-client` major 17, sama dengan engine Postgres proyek Supabase Stockpilot (dicek 30 Nov 2026). Lalu ada cek read-only `SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL` lewat `psql` 17. Kalau ada baris, job gagal sebelum backup dan deploy. Prisma 6.19.2, bila migrasi gagal dan pending ada bersamaan, hanya menulis `not yet been applied`, jadi `prisma migrate status` saja tidak menutup kasus itu. Kalau `to_regclass('_prisma_migrations')` kosong, tabel belum ada dan langkah itu lanjut. Setelah itu workflow menyimpan `pg_dump --schema-only --no-owner --no-privileges`, lalu mengunggah file itu. Data baris tidak di-dump. Tabel yang disentuh migrasi dapat berisi data sensitif, termasuk `User.hashedPassword` dan `User.plainPassword`. `pg_dump` menolak server yang major-nya lebih baru daripada client. Kalau dump gagal, deploy tidak dijalankan.

`npm ci --include=dev` memasang Prisma walau `NODE_ENV=production`. Perintah migrate memakai `npx --no-install prisma`, jadi runner tidak mengunduh versi Prisma lain.

Node di workflow adalah 20. Repo tidak punya `.nvmrc` dan `package.json` tidak punya field `engines`. `@types/node` bernilai `^20`, dan Next.js 16 membutuhkan Node 20.

Job migrate memakai environment `production`, syarat `github.ref == refs/heads/main`, `permissions` hanya `contents: read`, dan concurrency `prisma-migrate-prod` tanpa membatalkan run yang sedang berjalan.

## 8. Env dan secret

Nama saja. Tidak ada nilai di bagian ini. `MENGANTAR_API_KEY` diletakkan di path URL oleh kode di bagian 6; jangan menyalakan trace Cloudflare.

### Dibaca aplikasi (`process.env` di `src/` atau skema Prisma)

| Nama | Untuk apa |
| --- | --- |
| `DATABASE_URL` | URL Prisma. Di Worker diisi dari binding `HYPERDRIVE`, bukan dari var Wrangler. Dipakai juga `prisma/schema.prisma`. |
| `DIRECT_URL` | `directUrl` di `prisma/schema.prisma`. Tidak ada `process.env.DIRECT_URL` di `src/`. |
| `NEXTAUTH_SECRET` | Verifikasi JWT di `src/proxy.ts`. |
| `NEXTAUTH_URL` | Var di `wrangler.jsonc`. `src/` tidak membaca `process.env.NEXTAUTH_URL`. Tes config: `src/lib/cloudflare/worker-handlers.test.ts`. |
| `BOSBOT_SSO_SECRET` | Verifikasi cookie SSO. Kosong = SSO mati dan form password dipakai. |
| `SCALEV_API_URL` | Base REST Scalev. Kosong memakai default di `src/lib/scalev-config.ts`. |
| `SCALEV_API_KEY` | Bearer Scalev. |
| `MENGANTAR_BASE_URL` | Base API Mengantar. |
| `MENGANTAR_API_KEY` | Kredensial Mengantar. Key ada di path URL. |
| `CRON_SECRET` | Bearer `GET` cron. Lihat perbedaan RTS vs Scalev/pickup di bagian 3. |
| `STOCKPILOT_READONLY_TOKEN` | Bearer `GET /api/products` untuk JDM. |
| `STOCKPILOT_JDM_WRITE_TOKEN` | Bearer provisioning produk JDM. |
| `STOCKPILOT_JDM_WRITE_MODE` | `live` menulis. Nilai lain, termasuk kosong, menjadi dry-run (`src/lib/jdm-product-provisioning.ts`). |
| `INPUT_MENGANTAR_SEND_ENABLED` | Hanya `"1"` yang mengirim order Mengantar sungguhan. |
| `SUPABASE_URL` | URL proyek untuk klien service role. |
| `SUPABASE_SERVICE_ROLE_KEY` | Kunci service role storage lampiran PO. |
| `HEALTHCHECK_RETURNS_URL` | Ping setelah RTS selesai. `docs/migration/cloudflare-setup.md` menyebut URL ini boleh berisi token, jadi perlakukan sebagai secret. Jangan diisi di preview menurut dokumen itu. |
| `GACOR_BASE_URL` | Base sinyal ROP. Opsional. |
| `GACOR_ROP_SIGNALS_TOKEN` | Token sinyal ROP. Opsional. |
| `STOCK_GATE` | Hanya nilai `off` yang mematikan gerbang stok. |
| `STOCKPILOT_RUNTIME` | Diset kode Worker ke `cloudflare`. Bukan secret yang diisi orang. |
| `NODE_ENV` | Log Prisma dan cache klien Supabase di luar production. |
| `VERCEL_ENV` | Hanya kondisi di script `build` `package.json`. |

`src/lib/scalev-config.ts` menyatakan tidak ada `SCALEV_BASE_URL`.

Nama di `.env.example` (tanpa nilai): `DATABASE_URL`, `DIRECT_URL`, `NEXTAUTH_SECRET`, `BOSBOT_SSO_SECRET`, `STOCKPILOT_READONLY_TOKEN`, `STOCKPILOT_JDM_WRITE_TOKEN`, `STOCKPILOT_JDM_WRITE_MODE`, `GACOR_BASE_URL`, `GACOR_ROP_SIGNALS_TOKEN`.

### Binding Wrangler (bukan `process.env`)

`HYPERDRIVE`, `ASSETS`, `NEXT_INC_CACHE_R2_BUCKET`, `WORKER_SELF_REFERENCE`, `RtsSyncWorkflow`, `InputMengantarPullWorkflow`, `ScalevSyncWorkflow`, `MengantarPickupSyncWorkflow`, `NEXT_CACHE_DO_QUEUE`, `NEXT_TAG_CACHE_DO_SHARDED`.

### Hanya skrip, bukan runtime `src/`

`SCALEV_MCP_URL`, `FONNTE_API_TOKEN`, `SEED_TARGET`, `SEED_PASSWORD`, `SEED_TEST_DATABASE_URL`, `SEED_TEST_DIRECT_URL`, `SMOKE_USER`, `SMOKE_PASS`, `FINANCE_PASSWORD`, `HEAD_ADVERTISER_PASSWORD`, `STAFF_PASSWORD_DEPOK`, `STAFF_PASSWORD_BOGOR`.

## 9. Gotcha dan konvensi

- Per 30 Nov 2026, Postgres produksi hanya punya 5 nilai `UserRole`: `OWNER`, `WAREHOUSE_STAFF`, `HEAD_ADVERTISER`, `FINANCE`, `STOCK_VIEWER`. Schema dan kode sudah punya 8, termasuk `OPS_ADMIN`, `PACKER`, dan `INPUT_STAFF`. Migrasi `prisma/migrations/20261128053500_add_ops_packer_input_roles/migration.sql` belum dijalankan di produksi. Menyetel user ke salah satu dari tiga role itu akan error di produksi.
- Per 30 Nov 2026, blok `env.preview` masih ada di `wrangler.jsonc`, tetapi resource preview sudah dihapus: worker `stockpilot-preview`, empat workflow preview, Hyperdrive preview, bucket R2 preview, dan branch Supabase `s4-preview`. Jangan menjalankan `wrangler deploy --env preview`. Perintah itu akan membuat ulang resource yang sudah dihapus.
- Klien Prisma di Workers satu per request. `src/lib/prisma.ts` `createAdapterDb` memakai `PrismaPg` dengan `max: 1`. Request HTTP menyimpan klien di ctx lewat `clientForRequest` di `src/lib/cloudflare/pg-pools.ts`. Workflow dan cron membuka klien sendiri (`own`) dan memanggil `$disconnect` di `finally`. Di luar request, `getDb` melempar bila runtime Cloudflare tidak punya ctx.
- Timeout transaksi interaktif di klien Workers: `workersInteractiveTransaction` di `src/lib/prisma.ts` adalah `maxWait` 3000 ms dan `timeout` 8000 ms. Komentar di file itu: jalur Vercel tidak mengisi opsi ini. Route approve PO mengirim timeout sendiri 60000 ms ke `$transaction`.
- Jangan menyusun `include` atau `IN (...)` besar di Workers. Komentar `src/lib/prisma.ts`: di atas ambang, satu pesan pg bisa putus (sekitar 64 KB aman, 124 KB gagal). `PRISMA_PARAMETER_WARN_AT` = 1000 hanya memperingatkan, tidak menolak query. Query datar ada di `src/lib/rop.ts`, `src/domains/rop/calculate-rop.ts`, dan `src/lib/supplier-performance-load.ts` (chunk id produk 1000, filter lewat relasi, bukan daftar id).
- `observability.traces.enabled` false di top-level, preview, dan production (`wrangler.jsonc`). Tes `src/lib/cloudflare/worker-handlers.test.ts` mengunci itu. Alasan di `docs/migration/cloudflare-setup.md`: kunci Mengantar bisa ikut di path URL. Biarkan trace mati.
- Placement `aws:ap-southeast-1` di ketiga environment. Bukan smart placement (komentar `wrangler.jsonc`).
- `src/lib/cloudflare/pg-pools.ts` menambal `client.end()` karena di workerd event `close` tidak datang setelah `stream.end()`. Patch memanggil `socket.destroy()`.
- Runner Cloudflare mengabaikan fungsi kerja dan hanya membuat workflow. Runner Vercel menjalankan fungsi itu lewat `after()` dalam invocation yang sama, terbatas `maxDuration` route.
- Transfer stok tidak menulis `StockMutation`.
- Approve PO menulis `ORDERED`, sementara `PUT` masih mensyaratkan `APPROVED` untuk menandai diorder. Enum `APPROVED` tetap ada.
- `GET` RTS dan `GET` cron lain tidak memakai aturan secret yang sama (bagian 3).
- `docs/migration/cloudflare-setup.md` ketinggalan dari cron di `wrangler.jsonc`.
- `open-next.config.ts` masih menyebut revalidate ROP; route ROP sekarang `force-dynamic` (bagian 1).
- `scripts/check-arch.mjs`: tidak boleh ada siklus impor di `src/`. `src/lib/` tidak boleh mengimpor `src/app/`, `src/domains/`, `src/features/`, atau `src/components/`. `src/domains/` tidak boleh mengimpor app, features, atau components. `src/components/ui/` tidak boleh mengimpor app, domains, atau features. `src/features/` tidak boleh mengimpor `src/app/`. Batas keras file non-tes 450 baris, target lunak 350. File yang sudah tercatat di `scripts/arch-baseline.json` hanya boleh turun, tidak boleh naik.
- `eslint.config.mjs` mengabaikan artefak build Next, output, berkas next-env, hasil OpenNext, dan folder wrangler. Tidak ada daftar file sumber yang dikecualikan karena error lama. Beberapa baris memakai `eslint-disable-next-line` (contoh `src/lib/upload-helpers.ts`). `npm run lint` tidak dijalankan saat dokumen ini ditulis karena `node_modules` tidak ada di checkout.
- Label UI dan pesan error API yang ada di route ditulis dalam Bahasa Indonesia. Kontrak warna dan shell ada di `CLAUDE.md`. Token semantik, bukan palet Tailwind mentah.
- `Product.sku` dan pasangan `(productId, warehouseId)` adalah identitas stok. Kuantitas 0 tetap baris yang sah (`Inventory.quantity` default 0).
- Upload Scalev, Shopee, dan Mengantar memakai `reverseOutflowsInRange` per chunk 50. Komentar di `src/lib/upload-helpers.ts`: chunk yang sudah commit tidak ikut rollback bila chunk berikutnya gagal.
