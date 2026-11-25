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

| Nama | Catatan |
| --- | --- |
| `NEXTAUTH_SECRET` | Wajib sama dengan produksi Vercel. |
| `BOSBOT_SSO_SECRET` | |
| `SCALEV_API_KEY` | |
| `MENGANTAR_API_KEY` | |
| `CRON_SECRET` | Wajib di-set. Kalau kosong, route cron mengizinkan request tanpa bearer. |
| `STOCKPILOT_READONLY_TOKEN` | |
| `STOCKPILOT_JDM_WRITE_TOKEN` | |
| `SUPABASE_SERVICE_ROLE_KEY` | |

Jangan set `HEALTHCHECK_RETURNS_URL` di preview. Sync manual akan mem-ping healthcheck produksi kalau nama ini terisi.

### Production (`--env production`)

Nama yang sama dengan preview, ditambah:

| Nama | Catatan |
| --- | --- |
| `HEALTHCHECK_RETURNS_URL` | URL boleh berisi token. Perlakukan sebagai secret. |

`NEXTAUTH_SECRET` production juga sama dengan Vercel.

### Bukan secret worker

Sudah tertulis di `wrangler.jsonc`, jangan di-secret-kan dengan nilai lain:

| Nama | Preview | Production |
| --- | --- | --- |
| `NEXTAUTH_URL` | `https://<PREVIEW_WORKERS_DEV_HOST>` — ganti setelah URL preview ada | `https://stockpilot.my.id` |
| `INPUT_MENGANTAR_SEND_ENABLED` | `0` (kirim sungguhan hanya kalau persis `1`) | Salin dari Vercel. Jangan dikarang. Tidak di-commit. |
| `STOCKPILOT_JDM_WRITE_MODE` | `dry-run` (tulis JDM hanya kalau persis `live`) | Salin dari Vercel. Jangan dikarang. Tidak di-commit. |

Var biasa, salin dari Vercel, bukan secret. Belum di-commit karena nilainya milik lingkungan:

| Nama | Lingkungan |
| --- | --- |
| `MENGANTAR_BASE_URL` | preview dan production |
| `SUPABASE_URL` | preview dan production |
| `SCALEV_API_URL` | opsional. Kode punya default `https://api.scalev.com/v3`. |

`STOCK_GATE` jangan di-set. Hanya nilai persis `off` yang mematikan gerbang.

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

Lalu ganti placeholder di `wrangler.jsonc`:

| Placeholder | Diganti dengan |
| --- | --- |
| `<HYPERDRIVE_ID_PREVIEW>` | id dari `stockpilot-preview` |
| `<HYPERDRIVE_ID_PRODUCTION>` | id dari `stockpilot-production` (top-level dan `env.production`) |
| `<PREVIEW_WORKERS_DEV_HOST>` | host workers.dev preview, setelah version pertama ada |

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

Cron production, sama dengan `vercel.json`:

| Cron | Path lama Vercel | Kind |
| --- | --- | --- |
| `0 20 * * *` | `/api/scalev/sync` | `SCALEV_SYNC` |
| `15 20 * * *` | `/api/mengantar/sync` | `MENGANTAR_PICKUP_SYNC` |
| `0 0 * * *` | `/api/mengantar/returns/sync` | `RTS_SYNC` |

`env.preview.triggers.crons` adalah `[]`. Preview tidak menembak Scalev atau Mengantar sendiri.

## 4. Perintah build dan upload

Build Workers. Jangan memakai `npm run build`: script itu menjalankan `prisma migrate deploy` kalau `VERCEL_ENV=production`.

```bash
npx opennextjs-cloudflare build
npx wrangler deploy --dry-run
```

`npm run cf:build` dan `npm run cf:dry-run` memanggil perintah yang sama. Dry-run tidak membuat resource.

Upload versi, masih tanpa route, hanya setelah Hyperdrive, R2, dan secret di atas ada:

```bash
npx wrangler versions upload --env preview
npx wrangler versions upload --env production
```

Jangan jalankan `npx wrangler deploy`. Perintah itu mengirim traffic. Route tetap kosong sampai S6.

`wrangler dev` lokal boleh tanpa Hyperdrive remote karena `localConnectionString` dummy. Itu bukan bukti preview hidup.

## 5. Workers Builds

Di dashboard Cloudflare, sambungkan repo `akmaldyant-create/stockpilotjawani`. Jangan memasang custom domain.

| Setting | Branch bukan `main` | `main` |
| --- | --- | --- |
| Root directory | `/` (root repo) | `/` |
| Production branch | — | `main` |
| Build command | `npx opennextjs-cloudflare build` | `npx opennextjs-cloudflare build` |
| Deploy command | `npx wrangler versions upload --env preview` | `npx wrangler versions upload --env production` |
| Route / domain | tidak ada | tidak ada sampai S6 |

Non-production branch memakai deploy command preview. Hasilnya preview version URL, bukan route produksi.

Variabel build (bukan runtime, bukan password produksi). `prisma generate` butuh keduanya terisi:

| Nama | Nilai |
| --- | --- |
| `DATABASE_URL` | `postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot` |
| `DIRECT_URL` | `postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot` |

Node 20. Token API Builds: izin Workers Scripts Edit pada akun yang sama. Jangan menaruh token di repo.

Setelah branch non-main ter-upload, salin host preview ke `<PREVIEW_WORKERS_DEV_HOST>` lalu upload ulang supaya `NEXTAUTH_URL` cocok dengan URL yang dibuka browser.

## 6. Gerbang sebelum S5

Bagian ini belum dijalankan PR S4. Jangan menyebut preview hidup sebelum ada bukti.

1. Buka preview version URL dari Workers Builds.
2. `npm run smoke -- --base https://<PREVIEW_HOST> --readonly`
3. Proxy: `GET /dashboard` tanpa cookie harus `307` ke `/login`. `GET /api/inventory` tanpa sesi harus `401`.
4. Produksi Vercel tetap: `npm run smoke -- --base https://stockpilot.my.id --readonly`

### Proxy

`src/proxy.ts` tetap proxy Node bawaan Next.js 16. Next menolak `export const runtime` di file proxy (melempar error), jadi S4 tidak mengganti runtime.

Kalau uji preview menunjukkan proxy tidak jalan, fallback yang dipakai adalah **A**: handler edge OpenNext memanggil fungsi `proxy` yang sama. Kodenya sudah Web API (`Request`, `URL`, `crypto.subtle`). Fallback **B** (hanya guard `(app)/layout.tsx` + `server-api-auth`) butuh izin pemilik dan tidak dipilih di S4.
