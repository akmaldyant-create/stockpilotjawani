# ARCHITECTURE.md — Stokin (`stockpilotjawani`)

Arsitektur aktual di branch `main`: aplikasi Next.js 16 yang berjalan di **Cloudflare Workers** lewat OpenNext, terhubung ke **PostgreSQL 17 di VPS Vultr Singapura** (`bosbot-pg-sgp`) melalui **Cloudflare Hyperdrive (TLS)**, menyimpan cache & lampiran PO di **Cloudflare R2**, serta menjalankan sinkronisasi latar belakang menggunakan **Cloudflare Workflows**.

---

## 1. Gambaran Infrastruktur & Alur Sistem

| Komponen | Lokasi & Konfigurasi |
| :--- | :--- |
| **Worker Entry** | `worker.ts` → `src/lib/cloudflare/fetch-handler.ts` (menolak cepat probe scanner `.env`/`.git`/`.php`, membungkus `./.open-next/worker.js` dari `npm run cf:build`), `scheduled.ts`, `DOQueueHandler`, `DOShardedTagCache`, dan 4 `WorkflowEntrypoint`. |
| **Config Worker** | `wrangler.jsonc`: nama `stockpilot`, placement `aws:ap-southeast-1`, `limits.cpu_ms: 300000`, `workers_dev: false`, `preview_urls: false`, `observability.traces.enabled: false`. |
| **Database** | Prisma 6 (`@prisma/adapter-pg`) melalui binding `HYPERDRIVE` ke **PostgreSQL 17 (Vultr Singapura)** (`origin_connection_limit: 25`, `sslmode=require`, `BYPASSRLS` untuk `stockpilot_app`). `currentHyperdriveUrl()` di `src/lib/cloudflare/pg-pools.ts` memastikan setiap HTTP request selalu memakai connection string Hyperdrive aktif (1 `PrismaClient` per request `ctx`, `max: 1`, patch `client.end()` → `socket.destroy()` untuk `workerd`). Jalur baca panas Workers (`loadUserForToken`, `sidebar-alerts`, `warehouses`, `purchase-orders/stats`, `input-mengantar/list`) memakai `queryDirectPg()` (`src/lib/cloudflare/direct-pg.ts`) agar tidak membangunkan mesin WASM Prisma untuk query ringan. |
| **Lampiran PO & Cache** | `open-next.config.ts`: R2 Incremental Cache (`NEXT_INC_CACHE_R2_BUCKET`), DO Queue (`NEXT_CACHE_DO_QUEUE`), DO Tag Cache (`NEXT_TAG_CACHE_DO_SHARDED`). Upload/baca lampiran PO (`src/lib/cloudflare/r2-po-attachments.ts`) memakai bucket R2 (`_stokin-po-attachments/*`) sebagai penyimpanan utama dengan *fallback* legacy ke Supabase Storage. *Catatan:* `/api/rop` memakai `dynamic = "force-dynamic"` + cache memori & R2 bersama (`src/lib/cloudflare/r2-json-cache.ts`) selama 10 menit (`src/domains/rop/rop-cache.ts`, `rop-snapshot-v3.json`); `/api/inventory-health` memakai `force-dynamic` + cache memori & R2 10 menit (`src/domains/inventory-health/health-cache.ts`); `/api/products/last-suppliers` memakai cache memori & R2 5 menit; `/api/sidebar-alerts` memakai 1 query SQL + cache memori & R2 3 menit (`src/lib/sidebar-alerts.ts`); `/api/warehouses` memakai cache memori 60 detik (`src/lib/warehouse-cache.ts`); dan `loadUserForToken` memakai cache memori 30 detik (`src/lib/token-user-cache.ts`, di-invalidasi saat mutasi user/role/sync HQ). |
| **Workflows & Cron** | 4 jadwal cron di `wrangler.jsonc` (3 memicu Workflow sync, 1 menjalankan auto Iklan Mati Sync pukul 10:00, 13:00, & 18:00 WIB); 1 Workflow (`InputMengantarPullWorkflow`) dipicu manual dari UI/API. |
| **Legacy Vercel** | `vercel.json` & `src/lib/jobs/vercel-runner.ts` masih ada sebagai sisa pra-migrasi; produksi aktif memakai Cloudflare Workers. |

```mermaid
flowchart TB
  Browser["Browser User"] --> Worker["Cloudflare Worker (worker.ts + OpenNext)"]
  Worker --> HD["Hyperdrive Pooler (TLS)"] --> PG[("Vultr Postgres 17\n(bosbot-pg-sgp)")]
  Worker --> R2["R2 Incremental Cache + PO Attachments + Backup (.dump) + DO Queue/Tags"]
  Cron["4 Cron Triggers"] --> Scheduled["scheduled.ts"]
  Scheduled --> WF1["ScalevSyncWorkflow (03:00 WIB)"]
  Scheduled --> WF2["MengantarPickupSyncWorkflow (03:15 WIB)"]
  Scheduled --> WF3["RtsSyncWorkflow (07:00 WIB)"]
  Scheduled --> AutoRestock["Auto Iklan Mati Sync (10:00, 13:00, & 18:00 WIB)"]
  Worker -->|"Trigger manual"| WF4["InputMengantarPullWorkflow"]
  WF1 & WF2 & WF3 & WF4 --> HD
  WF1 <--> Scalev["Scalev REST v3"]
  WF2 & WF3 & WF4 <--> Mengantar["Mengantar API"]
  Worker <-->|"Sinyal ROP / Katalog & Provisioning"| Gacor["Gacor (jdm-ads)"]
```

---

## 2. Struktur Direktori & Batas Layer (`scripts/check-arch.mjs`)

```text
stockpilotjawani/
├── worker.ts                   # Entry Cloudflare Worker & ekspor 4 Workflows
├── wrangler.jsonc              # Binding Hyperdrive, R2, DO, Workflows, cron produksi
├── open-next.config.ts         # Cache OpenNext R2 + Durable Objects
├── prisma/
│   ├── schema.prisma           # Skema PostgreSQL (Prisma 6)
│   └── migrations/             # Migrasi SQL append-only
└── src/
    ├── proxy.ts                # Proxy Next.js 16 (lapisan optimistis sesi & path)
    ├── app/
    │   ├── (auth)/login/       # Halaman login password / Bosbot SSO
    │   ├── (app)/              # Entry halaman terproteksi (tipis)
    │   └── api/                # Adapter HTTP Route Handlers (Zod + auth + domain call)
    ├── features/<fitur>/       # Modul UI fitur (dashboard, inventory-health, mapping, packing-scan, pembelian, sales, settings, sync-job)
    ├── domains/<domain>/       # Logika bisnis server-side & pure functions (rop, inventory-health, products, packing, roles)
    ├── components/             # UI generik (ui/, layout/, products/, packing/, input-mengantar/)
    └── lib/                    # Primitif & integrasi lintas domain (prisma, auth, permissions, access, cloudflare/, jobs/)
```

### Aturan Ketergantungan & Ukuran File (`npm run check:arch`)
1. **Zero circular dependencies** di seluruh `src/`.
2. `src/lib/` tidak boleh mengimpor `app/`, `domains/`, `features/`, atau `components/`.
3. `src/domains/` tidak boleh mengimpor `app/`, `features/`, atau `components/`.
4. `src/components/ui/` tidak boleh mengimpor `app/`, `domains/`, atau `features/`.
5. `src/features/` tidak boleh mengimpor `app/`.
6. File non-test `.ts`/`.tsx` maksimal **450 baris** (target lunak **350 baris**). File lama di `scripts/arch-baseline.json` dikunci dengan mekanisme *ratchet* (hanya boleh berkurang).

---

## 3. Autentikasi, Bosbot SSO & Mesin Izin RBAC

1. **Login & Sesi (`src/lib/auth.ts`, `src/lib/bosbot-sso.ts`, `src/lib/bosbot-hq-client.ts`, `src/lib/bosbot-sso-user.ts`):**
   - Mendukung **Bosbot HQ SSO** (cookie `bosbot_sso`, HS256 JWT, `iss: https://app.bosbot.id`, `ver` integer ≥ 1, validasi `app_roles.stokin`) dengan verifikasi status sesi S2S live ke Bosbot HQ (`verifyHqSession`, cache 30 detik + grace 5 menit) serta pencabutan saat logout (`revokeHqSession`).
   - Saat `BOSBOT_SSO_SECRET` aktif, login password lokal diblokir untuk peran internal (`assignableFromHq !== false`) dan **hanya** terbuka untuk peran mitra eksternal (`assignableFromHq === false`, mis. `GUDANG_LUAR`). Pada login SSO pertama maupun sinkronisasi `GET /api/users` (`src/lib/hq-member-sync.ts`), akun internal disinkronkan dari Bosbot HQ; `role`/`name`/`status`/`password` internal dikunci ke HQ sementara Stokin hanya menetapkan `warehouseId`.
   - `loadUserForToken` memuat izin dari `RoleDefinition` + `RolePermission` dalam 1 `$queryRaw` (dengan fallback aman bila tabel RBAC belum ada).
2. **Mesin Izin RBAC (`src/lib/permissions.ts`, `src/domains/roles/role-admin.ts`):**
   - Mendefinisikan **42 permission keys** dan menegakkan `warehouse_scope` serta SoD PO di `validateRolePolicy` untuk peran bawaan maupun custom.
   - Seluruh endpoint sensitif (`inventory`, `stock-mutations`, `purchase-orders`, `products`, `sync-jobs`) menegakkan cakupan gudang (`scopedWarehouseId` / `canAccessWarehouse`), masking `supplier` & `manualHpp` (`cost.view`), `reorder.manage`, serta otorisasi jenis job (`canViewSyncJobKind`).
   - API katalog untuk Bosbot HQ: `GET /api/bosbot/roles` (HMAC bearer `BOSBOT_SSO_SECRET`), dan admin role CRUD di `/settings/roles` (`GET/POST/PATCH/DELETE /api/roles`).

---

## 4. Ringkasan Skema Database (`prisma/schema.prisma`)

- **Akses & Peran:** `User` (`role`, `roleKey`, `warehouseId`, `allowedFeatures`, `hashedPassword`), `RoleDefinition`, `RolePermission`.
- **Master & Stok:** `Product` (`sku` unik, `parentSku`, `isConsumable`, `initialHpp`, `manualHpp`, `leadTimeDays`, `reorderEnabled`), `Warehouse` (Kediri, Bogor, Depok), `Inventory` (unik `productId + warehouseId`), `StockSnapshot`, `StockMovement` (`IN`/`OUT`/`ADJUSTMENT`/`IMPORT`/`SNAPSHOT`), `StockMutation` (agregat harian HPP).
- **Operasional Gudang:** `PurchaseOrder` & `PurchaseOrderItem`, `Supplier`, `ProductBuyLink`, `StockOpname` & `StockOpnameItem`, `StockTransfer` & `StockTransferItem`, `OutboundOrder` & `OutboundOrderItem`, `ReturnLog` & `ReturnLogItem`, `PendingReturn` & `PendingReturnItem`, `Packer` (legacy), serta konsinyasi Shopee Kilat (`ShopeeKilatParcel` & `ShopeeKilatParcelItem` + gudang virtual `Shopee Kilat`). Filter packer di Riwayat Packing (`/packing-scan/riwayat`) dan Riwayat Retur (`/packing-scan/retur/riwayat`) lewat `GET /api/packers` mengambil akun Bosbot/Stokin aktif berizin `packing.scan` sesuai lingkup gudang (bukan tabel legacy `Packer`), dan `GET /api/returns` mendukung filter `packedByName`. Pemakaian harian bahan kemasan (`Product.isConsumable = true`) dicatat lewat `/packing-scan/kemasan` (`GET`/`POST /api/packing-scan/consumables`) ke `recordOutflow` + `StockMovement`, sementara `/api/stock-mutations` mendukung filter `kind=sellable|consumable|all`. PDF resi Shopee Kilat dibaca di browser (`pdfjs-dist` + `/pdf.worker.min.mjs`) di `/upload` (`POST /api/upload/shopee-kilat-pdf`), di-scan kirim lewat `/packing-scan/shopee-kilat` (`GET`/`POST /api/packing-scan/shopee-kilat`), diselesaikan HPP-nya saat upload Excel Shopee, dan ditangani returnya ke Gudang Depok lewat `POST /api/returns` (`GET /api/returns/lookup`).
- **Penjualan & Mapping:** `DailySales`, `ScalevMapping`, `ShopeeMapping`, `GudangMapping`, `ScalevStore`, `UnmappedItem`, `UnmappedShopeeItem`, `PendingScalevSale`, `PendingShopeeOrder`.
- **Input Mengantar & Integrasi:** `InputMengantarOrder`, `InputMengantarRun`, `InputMengantarAllocation`, `InputMengantarHandlerMapping`, `KodeposRef`, `MengantarSyncState`, `SyncJob`, `JdmProvisioningAttempt`. *(Tabel pensiun `MengantarOrder` & `MengantarOrderItem` telah dihapus melalui migrasi PR #88.)*

---

## 5. Penjadwalan & Integrasi Eksternal

| Jalur | Frekuensi / Pemicu | Modul Utama |
| :--- | :--- | :--- |
| **Scalev Sync** | Cron `0 20 * * *` (03:00 WIB) & manual | `ScalevSyncWorkflow` → `claimScalevCron` → `syncScalevDay` (`scalev-client.ts` REST v3) |
| **Mengantar Pickup** | Cron `15 20 * * *` (03:15 WIB) & manual | `MengantarPickupSyncWorkflow` → `syncMengantarPickup` (30 hari `pending_pickup`) |
| **RTS Sync** | Cron `0 0 * * *` (07:00 WIB) & manual | `RtsSyncWorkflow` → `runRtsChunk` → `rts-sync-apply.ts` (`PendingReturn`) |
| **Input Mengantar Pull** | Manual UI (`POST /api/input-mengantar/pull`) | `InputMengantarPullWorkflow` → `pullInputMengantar` |
| **JDM / Gacor Integration** | Server-to-server real-time + cron | `GET /api/products` (`sku-catalog`, `sku-search`, `ads-reporting-costs`), `POST/DELETE /api/integrations/jdm/product-provisioning`, fetch `/api/ads-reporting/rop-signals`, dan `POST /api/rop/sync-restock` (plus cron `0 3,6,11 * * *`) |
