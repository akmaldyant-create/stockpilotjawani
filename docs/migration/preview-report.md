# Laporan uji preview — slice S5 (fase 2)

Target: `https://stockpilot-preview.jawanimendunia.workers.dev`, version **66a71d32-a280-4567-87ee-c771b5ac845e** (deploy dan seed oleh Riz dari main `6854c5a`, sudah termasuk PR #54). Uji 26 Nov 2026, 13:50–14:56 WIB. Semua lewat HTTP dari box. Akun hanya `@uji.invalid`. Akun owner salinan tidak dipakai.

Bukti mentah ada di `/workspace/rtl5/s5p2/` (NOTES.md, m1-results.json, m2.log, m3.log, m4-*.log, o1-results.json, o1-db.json). Tidak ada secret di file mana pun.

**Ringkasan setelah putaran 3: 33 lulus, 0 gagal, 5 parsial (F1, O1, A2, C2, M2), 0 tidak dijalankan. Total 38 baris.** BUG-1 dan BUG-2 tidak muncul lagi di preview dari PR #55. Ada bug baru: BUG-3 (latency halaman ISR karena bucket R2 di ENAM sementara worker di SIN).

### Putaran 3 — preview dari PR #55 (15:50–16:03 WIB)

Preview version **fe925f59-2760-4eb8-ad1c-4569eb413d16** (head #55 `36c5711`, placement `aws:ap-southeast-1`, crons `[]`, tracing off; #55 belum merge). Dikonfirmasi read-only dengan `wrangler deployments list` (aktif 100%, dibuat 15:49 WIB). Header respons: `cf-placement: remote-SIN`. Uji 15:50–16:03 WIB. Tidak ada deploy, push, perubahan secret, atau tulis ke prod. Store Scalev seed tidak dinyalakan (lihat L5).

| Gate merge Riz | Hasil | Angka |
| --- | --- | --- |
| H2 lulus | **Lulus** | receive 200 dalam 1.219 ms; siklus baru create 1.654 ms + receive 1.065 ms |
| 0× 1101 saat load | **Lulus** | 3 run c=20 (200+200+400 request, 40% di-abort setelah byte pertama/tengah stream) + 3×40 follow-up: semua 200, 0× 1101, 0× 5xx. Tail: 0 exception |
| DB p50/p95 ≤1,5× Vercel | **Belum bisa dipastikan** | Preview dengan login p50 423–614 / p95 613–1.028 ms. Tidak ada baseline Vercel dengan login (S0 tanpa creds; login ke prod tidak dilakukan). Batas bawah Vercel (proxy saja, tanpa DB) p50 263–290 / p95 275–352 → rasio terhadap batas bawah 1,6–2,3× (p50). `/login` 4,8× lebih lambat (BUG-3) |
| Cron L5 tidak hilang | **Lulus** | 6/6 percobaan: cron saat manual RUNNING → 202 dan QUEUED (terlihat langsung lewat poll: QUEUED → RUNNING → SUCCEEDED); cron kedua → jobId sama; 0× 500 |
| A2/C2/M2 tercakup | **Parsial** | Sisi HTTP sudah; sisanya perlu browser (daftar di bawah) | BUG-1 memblokir S6.

**Putaran 2 (15:02–15:16 WIB, worker v775362f5, hanya secret yang berubah, bundle sama):** Riz memulihkan kredensial preview di luar `/tmp`. Yang dijalankan: G1 via bearer, kasus overlap cron Scalev, verifikasi ulang A3/L1/L2 dengan token baru, dan backfill RTS. `wrangler tail` tidak dijalankan di putaran ini karena wrangler di box belum terautentikasi. Latency dengan login tidak diulang (menunggu redeploy fix BUG-1/BUG-2). Hang 1101 di putaran ini: 0 dari semua request (`s5p2/hangstats.log`).

Catatan lingkungan:
- Egress box keluar dari colo Cloudflare **CMH (Ohio)** selama uji matrix, lalu **IAD** setelah box reboot pukul 14:53 WIB. Worker berjalan di colo itu, sedangkan DB ada di ap-southeast-1. Placement worker tidak diatur, jadi semua latency DB dari box ikut melebar.
- Box reboot pukul 14:53 WIB menghapus `/tmp`. Yang hilang: password seed, token preview, cookie sesi, dan log `wrangler tail` mentah. Ringkasan tail sudah dicatat sebelum reboot. Langkah yang perlu sesi setelah itu tidak dijalankan (lihat di bawah).

## Matrix §3

| ID | Skenario | Hasil | Bukti |
| --- | --- | --- | --- |
| A1 | Login benar, password salah, dan akun nonaktif | Lulus | Password benar → 200 + sesi OWNER. Password salah → 401. `nonaktif@uji.invalid` → 401. Catatan (perilaku lama): email huruf besar → 401, karena `lib/auth.ts:82` mencocokkan email persis. |
| A2 | Bosbot SSO | Parsial (HTTP) | Putaran 3: `GET /api/auth/bosbot-sso` di preview dan prod → 200 `{enabled:false,status:"disabled"}`. Cookie palsu tetap `disabled`. `DELETE` → 200 dan `Set-Cookie: bosbot_sso=…; Max-Age=0` (HttpOnly, Secure, SameSite=Lax). `wrangler secret list` (nama saja) mengonfirmasi `BOSBOT_SSO_SECRET` tidak ada di preview, dan SSO hanya dipaksa di domain bosbot. Alur SSO penuh tetap perlu browser + domain bosbot + secret. |
| A3 | Proteksi halaman `307` dan API `401` tanpa sesi | Lulus | 8 halaman → 307 `/login?callbackUrl=…`. 10 API GET dan 5 API POST/DELETE → 401. Diulang 15:04 WIB di v775362f5: 4 halaman → 307, 4 API GET + POST packing-scan → 401 (`s5p2/g1-tok.txt`). |
| A5 | Role dan cakupan gudang | Lulus (ada catatan) | Daftar packing, lookup, dan retur staf terbatas ke gudangnya. Lookup resi gudang B oleh staf-a → 409 "Pesanan ini untuk gudang…". penonton → 403 pada POST packing-scan dan users. staf-a → 403 pada users. Catatan (kode lama): `/api/inventory` untuk WAREHOUSE_STAFF mengembalikan semua gudang (40 baris), karena route tidak memakai scopedWarehouseId. |
| B1 | Packing-scan resi valid | Lulus | UJI-PACK-002 → 200. Stok SKU-02@A 12→11 (dicek SQL di branch). Scan kedua → 409. |
| B2 | Packing-scan resi dobel atau tidak dikenal | Lulus | Tidak dikenal → 404. Sudah discan → 409. Stok 0 (SKU-01@A) → 409 "Stok kurang". Resi kosong → 400. |
| B3 | Riwayat packing | Lulus | Daftar SCANNED (002, 004). Filter tanggal depan → 0. Endpoint stats OK. |
| C1 | Retur scan dari PendingReturn | Lulus | UJI-RESI-001 → 201. SKU-01@A 0→1. ReturnLog dibuat. Simpan kedua → 409. |
| C2 | Lookup retur live, tanpa simpan | Parsial (HTTP) | Putaran 3: resi fiktif yang tidak ada di DB (`UJILIVE0000000001`, `JX0000000000UJI`) masuk jalur live Mengantar → 404 "Resi tidak ditemukan" dalam ~0,9 dtk (owner dan staf-a), tanpa 500/1101 dan tanpa URL Mengantar di tail. Jalur sukses (resi RTS asli → PendingReturn baru) belum diuji karena butuh resi arsip Mengantar asli. |
| C3 | Retur case dan escape (`%`, `_`, huruf kecil) | Lulus | Lookup huruf kecil dan besar menemukan baris yang benar. `UJI%100_RESI` literal ditemukan. `UJI%` dan `UJI_RESI_001` → 404 (tidak ada wildcard). |
| C4 | Riwayat retur dan export | Lulus (API) | Owner melihat total 5. staf-b terbatas, total 2. Stats OK. Unduhan export CSV perlu browser. |
| D1 | Sync RTS cursor penuh | Lulus | Job `c0b3d483c1f474168ff22a6e9` RTS_SYNC MANUAL incremental, 13:54:18→14:02:22 WIB (8m04s), SUCCEEDED. Rincian di bagian RTS load test. |
| D2 | Sync RTS dobel klik | Lulus | Klik kedua saat job berjalan → 202 dengan jobId yang sama. Dua POST bersamaan → satu 202 dan satu 500 (BUG-1), tidak ada job ganda. |
| D3 | Sync RTS tutup tab | Lulus (server) | Job selesai tanpa polling klien. Progres UI setelah tab dibuka lagi perlu browser. |
| D4 | Ringkasan Sync RTS | Lulus | DTO sync-jobs RTS_SYNC memuat summary dan bucket skippedPodSummary. |
| E1 | Input Mengantar tarik antrian | Lulus | Job `c3bd90acde6ef5e5479f56d8f`, 14:50:16→14:50:48 WIB, SUCCEEDED. 124 order in_process asli ditarik. Semuanya `stok_kurang` karena seed tidak punya mapping, jadi ready 0. Klik kedua → jobId sama. |
| E2 | Input Mengantar kirim dry-run | Lulus (dry-run dipaksa) | Order 01a212c1… sementara di-set `ready` via SQL branch. Kirim `{dryRun:false}` → 200 `dryRun=true`, sent=0. Order lalu di-gate ulang ke stok_kurang, jadi jalur resolve payload tidak tercapai. Setelahnya sentAt, resi, dan sendError null. Bucket dikembalikan via SQL. Review kode: `continue` dry-run terjadi sebelum createPickupTimeSlot, createBatchOrder, dan changeScalevOrdersToShipped. |
| E3 | Mapping handler | Lulus | handler-mappings dan endpoint list → 200. |
| F1 | Sync Scalev | Parsial | Dua job SCALEV_SYNC (2026-11-25, 2026-11-24) SUCCEEDED dalam ~7 dtk. Tapi storesSkippedOff=1 karena sync toko seed mati, jadi 0 request ke API Scalev. Tanggal sama → jobId sama. 409 untuk tanggal lain tidak teramati karena job pertama sudah selesai. Tanggal salah → 400. |
| G1 | Cron manual | Lulus | Via `Authorization: Bearer <CRON_SECRET>` (15:04 WIB), ketiganya → 202 dan job `trigger=CRON` SUCCEEDED: pickup `c6b799d417dce678891822233` (15:04:25→15:04:48, fetched 332, upserted 0, skippedNoWarehouse 332). Scalev tanpa `date` `c91cff8d649a066404a0480be` (wibDate 2026-11-25, 6 dtk, apiRequests 0 karena toko seed off). RTS `c7436849b1bd8450c40006689` (15:04:33→15:12:26, 7m53s, 184 halaman, fetched 18.345, created 0, deleted 0, scratch 0 setelahnya). Sebelumnya jalur sesi (MANUAL) juga SUCCEEDED. |
| G2 | Cron tanpa bearer `401` | Lulus | 3 endpoint cron GET, masing-masing tanpa bearer dan dengan bearer salah: 6× 401 dalam 13–82 ms. |
| H1 | Stok | Lulus | Paginasi total 40 / 8 halaman. Filter gudang dan pencarian OK. |
| H2 | Transfer stok | Lulus (putaran 3) | v fe925f59, 15:53 WIB: receive TRF-20261126-001 oleh staf-b → 200 dalam 1.219 ms (RECEIVED). Receive ulang → 400 "Transfer ini sudah tidak dalam perjalanan". Siklus baru: create TRF-20261126-002 (SKU-03 ×1, staf-a) → 201 dalam 1.654 ms, receive → 200 dalam 1.065 ms. Perubahan data branch (SQL): SKU-03 A 11→10, B 14→17, kedua transfer RECEIVED. Putaran 1–2 di v66a71d32: receive 500 (BUG-2). |
| H3 | Stock opname | Lulus | SO gudang B dibuat dan diselesaikan, adjustedCount 1 (SKU-05@B 16→15). Setelah itu terkunci (409). |
| H4 | Movements / mutasi | Lulus | Keduanya → 200. |
| I1 | PO dan lampiran | Lulus | PO-20261126-001 dibuat. Upload bukti PNG → 200, txt ditolak 400, signed URL → 200. PAID lalu RECEIVED: 4 baik, 1 rusak. SKU-04@A 14→18. |
| I2 | Approval PO | Lulus | Approve oleh finance → 403. Approve oleh head advertiser → ORDERED. Approve ulang → 400. |
| J1 | Import CSV dan XLSX | Lulus (API) | upload-preview: matched 1, unmatched 1. Import membuat 1 (UJI-SKU-93). Parsing XLSX/CSV terjadi di klien, jadi perlu browser. |
| J2 | Upload dan mapping SKU | Lulus | scalev-mapping dan unmapped-items OK. `/api/mapping` tanpa param → 400 "channel atau tab tidak valid" (memang butuh param). |
| K1 | CRUD dasar | Lulus | Users n=8, gudang 2, daftar produk OK. Produk UJI-SKU-91 dibuat, diubah, dan dibaca ulang. Create oleh staf-a → 403. Suppliers 0. |
| K2 | Dashboard | Lulus | 24 halaman owner → 200 (p50 1,7 dtk). staf-a `/settings/users` → 307 `/packing-scan`. sales, rop, dan sidebar-alerts → 200. |
| L1 | Token JDM | Lulus | Token readonly: sku-catalog → 200 (total 20), sku-search → 200. Token yang sama di `/api/inventory` dan POST products → 401. Diulang dengan token baru (15:05 WIB): hasil sama; token salah → 401. |
| L2 | Integrasi JDM | Lulus | provisioning tanpa token → 401. Write token dengan body invalid → 400 (lolos proxy, ditolak validasi). Write token di GET products → 401. Mode preview `dry-run`. Diulang dengan write token baru (15:05 WIB): 401/400/401. |
| M1 | Aset PWA | Lulus | Ikon 200 (putaran 1). Putaran 3 (fix #55): `/manifest.json` tanpa sesi → 307 `/login?callbackUrl=%2Fmanifest.json`, sama dengan prod. Catatan perilaku lama (kode proxy sama dengan prod): dengan sesi, `/manifest.json` dan `/StockPilot-Design-System.pdf` → 307 ke beranda role (`/dashboard` atau `/packing-scan`) karena `canAccessPath` di `src/proxy.ts`. Manifest PWA tidak terjangkau untuk siapa pun; perlu dicek install PWA di browser. |
| M2 | Tampilan mobile | Parsial (HTTP) | Putaran 3, UA iPhone: `/login`, `/packing-scan`, dan `/packing-scan/retur` → 200 dengan `viewport=width=device-width, initial-scale=1`, link manifest, apple-touch-icon, dan theme-color #0F172A. staf-a `/dashboard` dan `/inventory` → 307 `/packing-scan`. Layout, kamera scan, dan install PWA perlu perangkat/browser. |
| N1 | Log tanpa secret | Lulus | Putaran 1: 852 event, 0 secret, 0 URL Mengantar. Putaran 3: `wrangler tail` disaring langsung ke penghitung (log mentah tidak disimpan, `s5p2/tail-r3-summary.json`): 1.313 event, semua outcome `ok`, 0 exception, 0 log error/warn, 0 nilai secret, 0 URL Mengantar (termasuk saat lookup live C2 dan cron). |
| N2 | 404 dan halaman error | Lulus (ada catatan) | Halaman tak dikenal (login) → 307 `/dashboard`; tanpa sesi → 307 login, sama dengan prod. API tak dikenal → 403 (login) / 401 (tanpa sesi, sama dengan prod). PO id salah → 404. Catatan (kode lama): JSON invalid ke packing-scan → 500 berisi pesan parser. |
| O1 | Latency | Parsial | Putaran 3: DB dengan login p50 423–614 ms / p95 613–1.028 ms (sebelumnya p50 2.442 / p95 7.300). Belum ada baseline Vercel dengan login, jadi gate ≤1,5× belum bisa dipastikan. `/login` (halaman ISR dari R2) regresi: p50 1.311 ms vs Vercel 274 ms (BUG-3). Lihat bagian Latency. |

## RTS load test

| Item | Hasil | Bukti |
| --- | --- | --- |
| Backfill banyak halaman di preview, progres tetap terbatas, hasil delete sama | Lulus (ada catatan) | Job `c7a8a21a140b952c05a12bf95` MANUAL `backfill=1`, 15:13:54→15:16:16 WIB (2m22s), SUCCEEDED. mode backfill, 62 halaman, fetched = unique = 6.148 (startDate = cutoff 2026-03-01). created 0, deleted 0. skippedNoWarehouse 5.933, skippedNotArrived 215. deleteSkipped `auto-delete-disabled` (3 kandidat). fetchComplete true, stoppedBy kosong. Ukuran progres/hasil akhir 1.089 B; maksimum di tengah run tidak teramati karena job selesai sebelum poll pertama. `MengantarSyncState` `rts-scratch:*` = 0 setelah job. Catatan: backfill dengan dateRange menarik lebih sedikit (6.148) dibanding cursor tanpa dateRange (18.345). Itu sesuai desain filter tanggal Mengantar, bukan bukti kehilangan data. Kesetaraan delete dengan Vercel tidak dibandingkan (auto-delete mati, tidak ada run prod). |
| Sync cursor penuh sampai selesai | Lulus | Diulang lewat cron bearer: job `c7436849b1bd8450c40006689`, 7m53s, angka sama (184 halaman, 18.345, created/deleted 0), progres maks teramati 3.168 B, akhir 1.409 B, scratch 4 di tengah run → 0 setelahnya. Run pertama: job `c0b3d483c1f474168ff22a6e9`, 8m04s, 184 halaman. fetched = unique = 18.345. created 0, deleted 0. skippedNoWarehouse 14.788 (seed dummy hanya 2 gudang). skippedNotArrived 3.557. deleteSkipped `auto-delete-disabled` (4 kandidat). fetchComplete true, stoppedBy kosong. Baris scratch: maks 5 selama run, 0 setelahnya. Ukuran progres: maks teramati 3.177 B, akhir 1.409 B (terbatas). RAM tidak diukur. |
| Dobel klik tetap satu job | Lulus | Klik kedua → jobId sama (202). POST bersamaan → satu 202 dan satu 500 hang, tetap satu job. |

## Cron manual

| Item | Hasil | Bukti |
| --- | --- | --- |
| G1 trigger cron manual di preview | Lulus | Bearer CRON_SECRET baru (15:04 WIB): pickup, Scalev, dan RTS → 202, job `trigger=CRON`, semuanya SUCCEEDED (detail di baris G1 matrix). Jalur sesi (MANUAL) juga SUCCEEDED. |
| G2 request tanpa bearer ditolak `401` | Lulus | 6× 401 (3 endpoint × tanpa bearer / bearer salah). |
| Cron Scalev tidak hilang saat job tanggal lain masih berjalan | **Lulus (putaran 3)** | v fe925f59, 15:59–16:01 WIB (`s5p2/r3-l5-*.json`, `r3-l5-poll*.json`). 5 percobaan manual (tanggal X) lalu cron bearer (tanggal Y) 1–2,5 dtk kemudian: semua 202. startedAt job cron = finishedAt manual +16–527 ms, artinya antri lalu dipromosikan. Cron kedua tanggal sama → jobId sama. Percobaan ke-6 dengan poll: manual RUNNING + cron **QUEUED** → manual SUCCEEDED → cron RUNNING → SUCCEEDED. 0× 500. Sync store seed tidak dinyalakan karena akan memanggil API Scalev asli dengan `SCALEV_API_KEY` dari prod; job tetap cukup lama (~1,5–4 dtk) untuk overlap. Putaran 2 di v775362f5 (lama, tidak terbukti): 3 percobaan 15:02–15:04 WIB (`s5p2/g1-l5*.log/json`). Status QUEUED tidak pernah teramati: dengan toko seed off, job Scalev hanya ~5 dtk, sedangkan tiap request butuh ~4–5 dtk. Jadi uji ini kurang bermakna di seed sekarang. (1) Manual 11-23 lalu cron 11-22: job cron dibuat setelah manual selesai; cron kedua → jobId sama. (2) Cron 11-20 dikirim 1,5 dtk setelah manual 11-21, saat manual masih RUNNING → **500 "Transaction API error: Transaction not found"** (BUG-2 di transaksi `beginScalevJob`). Cron itu hilang; cron berikutnya baru jalan setelah manual selesai. (3) Cron 11-18 menang balapan (RUNNING), manual 11-19 → 409 busy (benar). Cron kedua tanggal sama → job baru `c8d3bd49…` dengan startedAt 15:03:56,515, sebelum job pertama selesai (15:03:58,288). Kemungkinan `now` diambil sebelum menunggu lock, jadi belum tentu dua job jalan bersamaan; perlu dicek di PR fix. |

`triggers.crons` tetap `[]`. Tidak ada cron yang ditambahkan.

## Latency

### Putaran 3 (v fe925f59, placement SIN, 15:54–15:58 WIB)

Metode sama dengan O1 putaran 1 (`s5p2/r3.mjs lat`, N=30, sekuensial, preview dan prod diselang-seling untuk set tanpa sesi; set dengan sesi dijeda 300 ms). Prod hanya GET read-only tanpa sesi. Box keluar dari AS, jadi kedua sisi kini menanggung RTT ke Asia (~260 ms). Detail di `s5p2/r3-lat.json`.

| Endpoint (tanpa sesi) | Preview p50 / p95 / max | Prod Vercel p50 / p95 / max | Rasio p50 |
| --- | --- | --- | --- |
| `/login` (ISR HIT) | 1.311 / 2.590 / 7.793 | 274 / 814 / 1.058 | **4,8× (BUG-3)** |
| `/dashboard` (307) | 265 / 292 / 308 | 264 / 294 / 298 | 1,0× |
| `/api/inventory` (401) | 258 / 273 / 275 | 266 / 279 / 293 | 1,0× |
| `/api/auth/csrf` | 282 / 750 / 780 | 290 / 352 / 378 | 1,0× (p95 2,1×) |
| `/manifest.json` (307) | 257 / 285 / 300 | 268 / 321 / 327 | 1,0× |
| `/api/mengantar/returns/sync` (401) | 262 / 277 / 281 | 263 / 275 / 282 | 1,0× |

| Dengan sesi (DB), hanya preview | n | p50 | p95 | max | Putaran 1 |
| --- | --- | --- | --- | --- | --- |
| `/api/warehouses` | 30 | 423 | 613 | 752 | — (sesi hilang saat reboot) |
| `/api/inventory?page=1&limit=20` | 30 | 614 | 698 | 706 | — |
| 24 halaman owner (K2) | 24 | 558 | 1.028 | 1.097 | p50 1.701 / p95 2.325 |
| 8 API campuran ×5 | 40 | 600 | 911 | 1.054 | gabungan matrix p50 2.442 / p95 7.300 |

Semua 200, 0 hang. Tidak ada baseline Vercel dengan login: S0 jalan tanpa creds, dan login ke prod tidak dilakukan sesuai aturan. Gate ≤1,5× **belum bisa dipastikan**. Pembanding terdekat adalah batas bawah Vercel (proxy saja, tanpa DB) p50 263–290 ms: preview DB p50 423–614 ms = 1,6–2,3× batas bawah itu. Vercel dengan login pasti di atas batas bawah, jadi rasio sebenarnya lebih kecil, tapi belum terukur. Usul: ukur p50/p95 Vercel dengan login (mis. akun uji di prod atau DevTools oleh bos) sebelum S6, atau putuskan gate dengan angka ini.

Load + abort (`s5p2/r3-load-{1,2,3}.json`, 15:58–16:00 WIB, c=20, 8 path DB: `/dashboard`, `/api/inventory`, `/api/warehouses`, `/api/returns`, `/inventory`, `/api/sidebar-alerts`, `/api/purchase-orders`, `/packing-scan`):

| Run | Request | Abort byte pertama / tengah | 1101 | 5xx lain | Full read p50 / p95 / max | Follow-up 40 req: err, p50 / p95 / max |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 200 (8,1 dtk) | 40 / 40 | 0 | 0 | 573 / 1.171 / 2.167 | 0, 457 / 873 / 929 |
| 2 | 200 (8,4 dtk) | 40 / 40 | 0 | 0 | 552 / 1.795 / 2.379 | 0, 534 / 888 / 1.156 |
| 3 | 400 (14,5 dtk) | 80 / 80 | 0 | 0 | 548 / 1.425 / 2.613 | 0, 490 / 889 / 1.114 |

### Putaran 1 (v66a71d32, tanpa placement)

Diukur dari box (egress CF IAD saat O1, CMH saat matrix). Prod dilihat lewat edge Vercel syd1. Prod hanya menerima GET read-only tanpa sesi, N sama (30 per endpoint). Detail di `s5p2/o1-results.json` dan `s5p2/o1-db.json`.

Tanpa sesi (tidak menyentuh DB), N=30 per endpoint, ms:

| Endpoint | Preview p50 / p95 | Prod Vercel p50 / p95 |
| --- | --- | --- |
| `/login` | 112 / 225 | 276 / 372 |
| `/dashboard` (307) | 14 / 33 | 265 / 277 |
| `/api/inventory` (401) | 14 / 20 | 268 / 328 |
| `/api/auth/csrf` | 20 / 24 | 322 / 336 |
| `/manifest.json` | 16 / 23 (200) | 265 / 290 (307) |
| `/api/mengantar/returns/sync` (401) | 15 / 21 | 265 / 268 |

Dengan sesi (pakai DB), hanya preview, diambil dari request uji matrix yang berhasil di percobaan pertama:

| Metrik | Preview | Baseline Vercel | Hasil |
| --- | --- | --- | --- |
| p50 API/halaman dengan DB (n=98) | 2.442 ms | `baseline-vercel.json` S0: mis. A3.dashboard 334 ms, A3.packing-scan 68 ms (tanpa login) | Lebih lambat ~5–10× |
| p95 API/halaman dengan DB (n=98) | 7.300 ms | — | Gagal |
| Jendela sehat m3 (n=49) | p50 1.716 / p95 4.513 ms | — | Masih lambat |
| 24 halaman owner (K2) | p50 1.701 / p95 2.325 ms | — | — |

Request dengan sesi ke prod sengaja tidak diukur (tidak memakai akun prod). Penyebab utama dugaan: worker berjalan di colo AS, jauh dari DB Singapura, ditambah koneksi baru per request. Lihat BUG-1/BUG-2.

## Bug ditemukan

Status setelah putaran 3: BUG-1 dan BUG-2 tidak muncul lagi di preview dari PR #55 (`36c5711`). Hasilnya: 0× 1101 dari ~1.300 request termasuk 320 abort, H2 lulus, cron L5 tidak 500. BUG-3 baru.

**BUG-3 (baru, putaran 3): halaman ISR/statis lambat setelah placement SIN karena bucket R2 incremental cache ada di ENAM.**
- Repro: `curl /login` di preview berulang. Header `x-nextjs-cache: HIT`, `cf-placement: remote-SIN`, TTFB 0,88–2,0 dtk. N=30: p50 1.311 / p95 2.590 / max 7.793 ms, vs Vercel 274 / 814 dan vs preview putaran 1 (tanpa placement) 112 / 225.
- Bukti: `wrangler r2 bucket info` (read-only): `stockpilot-inc-cache-preview` location **ENAM**, `stockpilot-inc-cache-production` juga **ENAM**. Worker kini jalan di SIN, jadi tiap baca cache R2 (dan mungkin DO tag cache/queue yang dibuat di AS) menyeberang Pasifik. Halaman dinamis dengan DB tidak kena (p50 ~0,4–0,6 dtk).
- Dugaan file: `wrangler.jsonc` (placement + binding R2 `NEXT_INC_CACHE_R2_BUCKET`) dan `open-next.config.ts` (`r2IncrementalCache`, `doShardedTagCache`, `doQueue`).
- Saran (belum dikerjakan): bucket R2 baru dengan location hint APAC (preview dan production, sebelum S6), atau bungkus dengan regional cache OpenNext (`withRegionalCache`). Butuh resource Cloudflare baru, jadi perlu keputusan Riz.
- Dampak ke user Indonesia: halaman statis seperti `/login` kemungkinan ~1 dtk lebih lambat dari Vercel.

Catatan putaran 1–2 (BUG-1/BUG-2 dicatat sebelum fix):

**BUG-1 (blocker S6): request dengan DB intermiten atau berkepanjangan → 500 Cloudflare 1101 "Worker's code had hung".**
- Repro: kirim beberapa request berurutan dengan sesi, misalnya `/api/warehouses` atau `/api/inventory`, atau login.
- Pola: 500 dan 200 berselang-seling. Kadang semua 500 selama beberapa menit selama traffic berlanjut, lalu pulih setelah ~3–4 menit diam. Request yang berhasil butuh 2,2–9 dtk.
- Terlihat di login, warehouses, inventory, returns, dan lainnya. Tail mencatat ratusan exception hang (293 dari 852 event pada satu jendela). Run m3 (14:47 WIB) 0 hang dari 73 request, jadi intermiten.
- Dugaan: client `__spDb` / pg Pool di globalThis dipakai lintas request (cross-request I/O). Selain itu `__spInflight` tidak pernah turun saat runtime membatalkan request yang hang, jadi pool tidak pernah dilepas dan isolate "teracuni".
- File: `src/lib/prisma.ts` (singleton()), `src/lib/cloudflare/pg-pools.ts`, `src/lib/cloudflare/fetch-handler.ts`.

**BUG-2: `prisma.$transaction` interaktif melewati timeout default 5 dtk → "Transaction API error: Transaction not found".**
- Repro: POST receive transfer TRF-20261126-001 → 500 "Gagal memproses transfer" (deterministik, 2×). Pernah juga sekali saat create transfer.
- Putaran 2: cron Scalev (`GET /api/scalev/sync`, bearer) yang masuk saat job manual tanggal lain RUNNING → 500 dengan error yang sama dari transaksi `beginScalevJob`. Akibatnya cron itu hilang, persis kasus yang mau dicegah fix cron Scalev 409 di S5. Di Workers produksi, cron 03:00 bisa hilang kalau ini tidak dibereskan.
- Dugaan: latency per query tinggi (worker di CMH/IAD, DB ap-southeast-1, tanpa placement) ditambah koneksi baru per request.
- Saran: Smart Placement atau placement hint dekat ap-southeast-1, dan/atau opsi `timeout`/`maxWait` pada transaksi.
- Data aman: rollback bersih.

**Observasi (kode lama, bukan regresi migrasi):**
- Login email case-sensitive (A1).
- `/api/inventory` tidak memakai scope gudang untuk staf (A5).
- JSON invalid ke packing-scan → 500 berisi pesan parser (N2).
- `/manifest.json` tanpa sesi → 200 di preview, 307 di prod (M1). Sudah disamakan di #55 (putaran 3: 307).
- Dengan sesi, `/manifest.json` dan `/StockPilot-Design-System.pdf` → 307 ke beranda role karena `canAccessPath` di `src/proxy.ts` (kode sama dengan prod). Manifest PWA tidak terjangkau; cek install PWA di browser.

## Sisa risiko

- BUG-1 dan BUG-2 lolos uji di preview #55, tapi #55 belum merge. Production worker belum diuji dengan fix ini.
- BUG-3: bucket R2 (preview dan production) di ENAM, worker di SIN. Halaman ISR ~1 dtk lebih lambat. Perlu keputusan sebelum S6.
- Gate latency DB ≤1,5× belum bisa dipastikan tanpa baseline Vercel dengan login.
- Cron Scalev overlap sudah lulus di putaran 3 (QUEUED teramati), tapi dengan toko seed off (job 1,5–4 dtk, 0 request API Scalev). Durasi job Scalev asli belum diuji di Workers.
- F1 tidak memanggil API Scalev sungguhan (toko seed off).
- E2 hanya membuktikan dry-run dipaksa. Jalur payload/kirim nyata tidak tercapai, dan memang sengaja tidak dikirim.
- Backfill RTS sudah jalan (62 halaman, 2m22s), tapi kesetaraan delete dengan Vercel belum dibandingkan. Auto-delete preview mati.
- N1: putaran 1 (sampai 14:53 WIB) dan putaran 3 (15:50–16:03 WIB) di-tail; putaran 2 tidak. Tail Cloudflare bisa melewatkan event saat volume tinggi (1.313 event tercatat dari ~1.500 request putaran 3).
- `INPUT_MENGANTAR_SEND_ENABLED="1"` dan `STOCKPILOT_JDM_WRITE_MODE=live` produksi wajib dikonfirmasi saat S6. Preview `"0"` dan `dry-run`.
- Seed adalah data dummy (2 gudang). Angka skip RTS besar karena itu.
- Data uji tersisa di DB branch: transfer TRF-20261126-001 dan -002 RECEIVED (SKU-03 A 10, B 17), ±16 job SCALEV_SYNC uji, PO-20261126-001, SO gudang B, produk UJI-SKU-91/93, ReturnLog UJI-RESI-001, job sync.
- 6 objek R2 yatim dari deploy saya yang terputus sudah dihapus Riz.

## Checklist uji preview

- [x] Matrix A1–O1: 33 lulus, 0 gagal, 5 parsial (F1, O1, A2, C2, M2)
- [x] Load test RTS: cursor penuh (2×), backfill, dan dobel klik lulus; kesetaraan delete vs Vercel belum
- [x] Cron manual: G1 bearer, G2, dan overlap cron Scalev (QUEUED) lulus
- [~] Latency p50/p95: DB p50 423–614 ms (gate ≤1,5× belum bisa dipastikan, tidak ada baseline Vercel login); `/login` 4,8× lebih lambat (BUG-3); load c=20 dengan abort 0× 1101

### Masih perlu cek browser

- A2 SSO Bosbot (desktop dan mobile, perlu BOSBOT_SSO_SECRET dan domain bosbot)
- M2 tampilan mobile dan scan kamera (packing dan retur)
- Install PWA (manifest dengan sesi 307 ke beranda, perilaku lama)
- C4 unduh export CSV retur
- C2 jalur sukses dengan resi RTS Mengantar asli (atau via HTTP kalau ada resi asli)
- J1 parsing XLSX/CSV di klien
- D3 progres sync di UI setelah tab ditutup dan dibuka lagi
- Screenshot UI halaman utama
