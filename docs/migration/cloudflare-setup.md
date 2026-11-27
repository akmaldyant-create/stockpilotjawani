# Setup Cloudflare — slice S4

Dokumen ini untuk orang yang memegang akun Cloudflare. PR S4 hanya menambah kode dan konfigurasi. PR ini tidak membuat Hyperdrive, Worker, Workflow, R2, Durable Object, Workers Builds, atau DNS, dan tidak menjalankan `wrangler deploy` maupun `wrangler secret`.

Produksi aplikasi tetap di Vercel. `vercel.json` dan script `npm run build` tidak diubah. Jangan memasang route atau domain kustom sampai S6.

Jangan cetak nilai secret ke terminal, log, PR, atau chat. Perintah di bawah memakai nama dan placeholder saja.

## 1. Nama secret

Salin nilai dari env Vercel proyek `inventory-app`. `NEXTAUTH_SECRET` preview harus sama persis dengan produksi Vercel.

File sementara, permission 600, di luar repo, lalu hapus:

```bash
umask 077
file=$(mktemp)
chmod 600 "$file"
# Isi file dengan baris NAMA=nilai. Jangan echo isi file.
npx wrangler secret bulk "$file" --env preview
rm -f "$file"
```

Ulangi dengan `--env production` dan file sementara yang lain. Hapus file itu juga.

### Preview (`--env preview`)

Semua secret preview diambil dari **branch Supabase yang dibuat Riz**, bukan dari proyek produksi.

| Nama | Catatan |
| --- | --- |
| `NEXTAUTH_SECRET` | Wajib sama dengan produksi Vercel. Bukan rahasia database. |
| `BOSBOT_SSO_SECRET` | |
| `SCALEV_API_KEY` | |
| `MENGANTAR_API_KEY` | |
| `CRON_SECRET` | Wajib di-set. Kalau kosong, route cron mengizinkan request tanpa bearer. |
| `STOCKPILOT_READONLY_TOKEN` | |
| `STOCKPILOT_JDM_WRITE_TOKEN` | |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role **branch preview**, bukan service role produksi. |

Jangan set `HEALTHCHECK_RETURNS_URL` di preview. Sync manual akan mem-ping healthcheck produksi kalau nama ini terisi.

Hyperdrive preview memakai connection string branch yang sama, lewat `wrangler hyperdrive create`, bukan `DATABASE_URL` produksi.

### Production (`--env production`)

Nama yang sama dengan preview, ditambah:

| Nama | Catatan |
| --- | --- |
| `HEALTHCHECK_RETURNS_URL` | URL boleh berisi token. Perlakukan sebagai secret. |

`NEXTAUTH_SECRET` production juga sama dengan Vercel.

### Var biasa, sudah di `vars` tiap environment

Wrangler menghapus var dashboard yang tidak ada di config. Supaya `MENGANTAR_BASE_URL` tidak hilang (tanpa itu sync RTS langsung gagal), nama non-secret ditulis di `vars`. Bukan `keep_vars`, karena bring-up pertama belum punya var dashboard.

| Nama | Preview | Production dan top-level |
| --- | --- | --- |
| `NEXTAUTH_URL` | `https://stockpilot-preview.jawanimendunia.workers.dev` | `https://stockpilot.my.id` |
| `SCALEV_API_URL` | `https://api.scalev.com/v3` (default kode, publik) | sama |
| `MENGANTAR_BASE_URL` | `https://api-public.mengantar.com` | `https://api-public.mengantar.com` |
| `SUPABASE_URL` | `https://ltouteulrkrmqtrjnkgj.supabase.co` (branch preview) | `https://zxwvupdpgiqfkolsdkti.supabase.co` |
| `INPUT_MENGANTAR_SEND_ENABLED` | `0` (bukan `"1"`, jadi tidak kirim order) | `1` |
| `STOCKPILOT_JDM_WRITE_MODE` | `dry-run` (bukan `"live"`) | `live` |

`INPUT_MENGANTAR_SEND_ENABLED="1"` di produksi disimpulkan dari data produksi, bukan dibaca dari env Vercel. Nilai ini wajib dikonfirmasi lagi saat cutover S6. `"1"` mengirim order sungguhan. Preview tetap `"0"`.

Vercel punya `SCALEV_BASE_URL`. Nama itu tidak dibaca `src/`. Yang dipakai kode adalah `SCALEV_API_URL`, dan nilainya tetap `https://api.scalev.com/v3` di semua environment.

Nama worker preview di config adalah `stockpilot-preview`. Host stabil workers.dev-nya `stockpilot-preview.jawanimendunia.workers.dev`, bukan URL versi yang berubah tiap upload.

Nilai non-rahasia di `vars` dan id Hyperdrive sudah diisi di S5. Jangan menyalin URL Supabase produksi ke preview.

`STOCK_GATE` sengaja tidak di-set. Hanya nilai persis `off` yang mematikan gerbang.

### Storage preview

Upload lampiran PO memakai `getSupabaseAdmin()` dan bucket `po-attachments` di project yang ditunjuk `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`. Tidak ada nama bucket produksi yang di-hardcode terpisah. Kalau kedua env preview berasal dari branch Supabase Riz, file masuk ke storage branch itu, bukan bucket produksi. Jangan mengisi preview dengan URL atau service role produksi.

`DATABASE_URL` tidak dipakai runtime worker. Koneksi datang dari binding `HYPERDRIVE`. `DIRECT_URL` tidak dibaca `src/`. Keduanya tetap dibutuhkan saat `prisma generate` (lihat variabel build di bawah) dan boleh dummy.

## 2. Binding di `wrangler.jsonc`

Nama binding sama di top-level, `env.preview`, dan `env.production`. Wrangler tidak mewarisi binding ke named environment, jadi ketiganya diulang.

| Binding | Jenis | Class / catatan |
| --- | --- | --- |
| `HYPERDRIVE` | Hyperdrive | |
| `RtsSyncWorkflow` | Workflow | class `RtsSyncWorkflow` |
| `InputMengantarPullWorkflow` | Workflow | class `InputMengantarPullWorkflow` |
| `ScalevSyncWorkflow` | Workflow | class `ScalevSyncWorkflow` |
| `MengantarPickupSyncWorkflow` | Workflow | class `MengantarPickupSyncWorkflow` |
| `ASSETS` | Assets | direktori `.open-next/assets` |
| `NEXT_INC_CACHE_R2_BUCKET` | R2 | cache incremental `/api/rop` (`revalidate = 60`) |
| `WORKER_SELF_REFERENCE` | service | menunjuk worker environment yang sama |
| `NEXT_CACHE_DO_QUEUE` | Durable Object | class `DOQueueHandler` |
| `NEXT_TAG_CACHE_DO_SHARDED` | Durable Object | class `DOShardedTagCache` |

`DOQueueHandler` dan `DOShardedTagCache` di-export dari `worker.ts` (di-reexport dari worker OpenNext). Migrasi Durable Object `v1` (`new_sqlite_classes`) ikut di tiap environment dan baru diterapkan saat version upload pertama, bukan oleh PR ini.

Tidak ada binding KV. OpenNext menandai KV eventually consistent. Revalidasi berwaktu memakai antrean Durable Object. `revalidatePath` memakai tag cache Durable Object.

Observability, di ketiga environment: `logs.enabled` true, `traces.enabled` false, sampling trace 0. Jangan menyalakan trace. Kunci Mengantar bisa ikut di path URL.

`limits.cpu_ms` 300000. `compatibility_flags`: `nodejs_compat`. `compatibility_date`: `2026-11-25`.

## 3. Nama resource dan placeholder yang diganti

Buat Hyperdrive dengan cache SQL mati. Wrangler 4.168 tidak menerima field `caching` pada binding (`additionalProperties: false`). Cache dimatikan saat resource dibuat (`--caching-disabled`), itu yang membuat `caching.disabled` pada konfigurasi Hyperdrive.

```bash
npx wrangler hyperdrive create stockpilot-preview \
  --connection-string "<CONNECTION_STRING_SUPABASE_PREVIEW_BRANCH>" \
  --caching-disabled

npx wrangler hyperdrive create stockpilot-production \
  --connection-string "<CONNECTION_STRING_SUPABASE_PRODUCTION>" \
  --caching-disabled
```

Connection string tidak boleh masuk git, log, atau chat. Pakai string Supabase branch yang sesuai. Preview mengarah ke branch preview Supabase, bukan database produksi.

Nilai non-secret di `wrangler.jsonc` sudah diisi pada S5. Tidak ada placeholder `<...>` tersisa.

| Tempat | Nilai |
| --- | --- |
| Hyperdrive preview | `37fa2fa9907e47f197de784b91960947` |
| Hyperdrive top-level dan `env.production` | `7897d3422ce44775acb54d00a7cfaf36` |
| `MENGANTAR_BASE_URL` semua environment | `https://api-public.mengantar.com` |
| `SUPABASE_URL` preview | `https://ltouteulrkrmqtrjnkgj.supabase.co` |
| `SUPABASE_URL` top-level dan production | `https://zxwvupdpgiqfkolsdkti.supabase.co` |
| `INPUT_MENGANTAR_SEND_ENABLED` preview | `0` |
| `INPUT_MENGANTAR_SEND_ENABLED` top-level dan production | `1` |
| `STOCKPILOT_JDM_WRITE_MODE` preview | `dry-run` |
| `STOCKPILOT_JDM_WRITE_MODE` top-level dan production | `live` |

`INPUT_MENGANTAR_SEND_ENABLED="1"` produksi disimpulkan dari data produksi, bukan dari daftar env Vercel. Konfirmasi ulang saat cutover S6 sebelum cron atau domain dipasang. `"1"` mengirim order. `"live"` menulis JDM. Preview tidak memakai kedua nilai itu.

`SCALEV_BASE_URL` ada di Vercel tetapi tidak dibaca `src/`. Config tetap memakai `SCALEV_API_URL` = `https://api.scalev.com/v3`.

`localConnectionString` di binding adalah dummy `127.0.0.1` untuk `wrangler dev` tanpa resource remote. Bukan database sungguhan.

Bucket R2, nama persis seperti di config:

```bash
npx wrangler r2 bucket create stockpilot-inc-cache-preview
npx wrangler r2 bucket create stockpilot-inc-cache-production
```

Nama Workflow yang diharapkan config. Jangan buat manual dengan nama lain. Version upload mendaftarkan class-nya.

| Environment | Binding | Nama Workflow |
| --- | --- | --- |
| preview | `RtsSyncWorkflow` | `stockpilot-preview-rts-sync` |
| preview | `InputMengantarPullWorkflow` | `stockpilot-preview-input-mengantar-pull` |
| preview | `ScalevSyncWorkflow` | `stockpilot-preview-scalev-sync` |
| preview | `MengantarPickupSyncWorkflow` | `stockpilot-preview-mengantar-pickup-sync` |
| production | `RtsSyncWorkflow` | `stockpilot-rts-sync` |
| production | `InputMengantarPullWorkflow` | `stockpilot-input-mengantar-pull` |
| production | `ScalevSyncWorkflow` | `stockpilot-scalev-sync` |
| production | `MengantarPickupSyncWorkflow` | `stockpilot-mengantar-pickup-sync` |

Worker: preview `stockpilot-preview` (`workers_dev: true`, tanpa route). Production `stockpilot` (`workers_dev: false`, tanpa route). `env.production.services[0].service` adalah `stockpilot`. Preview menunjuk `stockpilot-preview`.

Cron top-level, `env.preview`, dan `env.production` semuanya `[]` sampai S6. `wrangler deploy` bring-up tidak menyalakan cron, jadi tidak dobel dengan cron Vercel.

Jadwal yang baru diisi pada cutover S6, sama dengan `vercel.json`:

| Cron | Path lama Vercel | Kind |
| --- | --- | --- |
| `0 20 * * *` | `/api/scalev/sync` | `SCALEV_SYNC` |
| `15 20 * * *` | `/api/mengantar/sync` | `MENGANTAR_PICKUP_SYNC` |
| `0 0 * * *` | `/api/mengantar/returns/sync` | `RTS_SYNC` |

Preview juga kosong. Kalau nanti diisi, cron itu memakai Hyperdrive preview (database branch), bukan produksi. Sampai S6 lebih aman dibiarkan kosong supaya preview tidak memanggil Scalev atau Mengantar sendiri.

## 4. Perintah build dan upload

Build Workers. Jangan memakai `npm run build`: script itu menjalankan `prisma migrate deploy` kalau `VERCEL_ENV=production`.

```bash
npx opennextjs-cloudflare build
npx wrangler deploy --dry-run
```

`npm run cf:build` dan `npm run cf:dry-run` memanggil perintah yang sama. Dry-run tidak membuat resource.

`wrangler versions upload` menolak worker yang belum ada dan tidak menjalankan migrasi Durable Object `v1`. Bring-up pertama, setelah Hyperdrive, R2, dan secret ada:

```bash
npx wrangler deploy --env preview
npx wrangler deploy --env production
```

Aman untuk cron: `triggers.crons` preview, production, dan top-level adalah `[]`. Route juga kosong, jadi deploy tidak mengambil domain produksi dan tidak menjadwalkan sync.

Setelah worker itu ada, upload berikutnya:

```bash
npx wrangler versions upload --env preview
npx wrangler versions upload --env production
```

`wrangler dev` lokal boleh tanpa Hyperdrive remote karena `localConnectionString` dummy. Itu bukan bukti preview hidup.

Fetch worker tidak mengunci body response. `ctx.waitUntil` menutup pool halaman setelah stream selesai dan tidak ada request HTTP lain. Pool workflow, cron, dan penanda gagal ditutup sendiri lewat `$disconnect`, bukan ikut pool halaman. `client.end()` di workerd tidak menyelesaikan handshake `stream.end()`, jadi penutup memanggil `socket.destroy()` supaya event `close` muncul. Klien Prisma tidak dibagi antar bundle. Singleton Prisma di Vercel tidak berubah.

## 5. Workers Builds

Di dashboard Cloudflare, sambungkan repo `akmaldyant-create/stockpilotjawani`. Jangan memasang custom domain.

| Setting | Branch bukan `main` | `main` |
| --- | --- | --- |
| Root directory | `/` (root repo) | `/` |
| Production branch | — | `main` |
| Build command | `npx opennextjs-cloudflare build` | `npx opennextjs-cloudflare build` |
| Deploy command, bring-up pertama | `npx wrangler deploy --env preview` | `npx wrangler deploy --env production` |
| Deploy command, setelah worker ada | `npx wrangler versions upload --env preview` | `npx wrangler versions upload --env production` |
| Route / domain | tidak ada | tidak ada sampai S6 |

Builds yang pertama kali membuat worker harus `wrangler deploy`, bukan `versions upload`. Setelah worker dan migrasi DO `v1` ada, ganti perintah Builds ke `versions upload` supaya push berikutnya tidak mengirim ulang seluruh traffic. Cron tetap kosong sampai S6, jadi `deploy` tidak menyalakan jadwal.

Variabel build (bukan runtime, bukan password produksi). `prisma generate` butuh keduanya terisi:

| Nama | Nilai |
| --- | --- |
| `DATABASE_URL` | `postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot` |
| `DIRECT_URL` | `postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot` |

Node 20. Token API Builds: izin Workers Scripts Edit pada akun yang sama. Jangan menaruh token di repo.

`NEXTAUTH_URL` preview sudah host stabil `https://stockpilot-preview.jawanimendunia.workers.dev` (nama worker `stockpilot-preview`). Bukan URL versi yang berubah tiap upload.

## 6. Gerbang sebelum S5

Bagian ini belum dijalankan PR S4. Jangan menyebut preview hidup sebelum ada bukti.

1. Buka preview version URL dari Workers Builds.
2. `npm run smoke -- --base https://<PREVIEW_HOST> --readonly`
3. Proxy: `GET /dashboard` tanpa cookie harus `307` ke `/login`. `GET /api/inventory` tanpa sesi harus `401`.
4. Produksi Vercel tetap: `npm run smoke -- --base https://stockpilot.my.id --readonly`

### Proxy

`src/proxy.ts` tetap proxy Node bawaan Next.js 16. Next menolak `export const runtime` di file proxy (melempar error), jadi S4 tidak mengganti runtime.

Kalau uji preview menunjukkan proxy tidak jalan, fallback yang dipakai adalah **A**: handler edge OpenNext memanggil fungsi `proxy` yang sama. Kodenya sudah Web API (`Request`, `URL`, `crypto.subtle`). Fallback **B** (hanya guard `(app)/layout.tsx` + `server-api-auth`) butuh izin pemilik dan tidak dipilih di S4.
