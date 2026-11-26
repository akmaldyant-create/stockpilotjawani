# Laporan uji preview — slice S5 (fase 2)

Target: `https://stockpilot-preview.jawanimendunia.workers.dev`, version **66a71d32-a280-4567-87ee-c771b5ac845e** (deploy dan seed oleh Riz dari main `6854c5a`, sudah termasuk PR #54). Uji 26 Nov 2026, 13:50–14:56 WIB. Semua lewat HTTP dari box. Akun hanya `@uji.invalid`. Akun owner salinan tidak dipakai.

Bukti mentah ada di `/workspace/rtl5/s5p2/` (NOTES.md, m1-results.json, m2.log, m3.log, m4-*.log, o1-results.json, o1-db.json). Tidak ada secret di file mana pun.

**Ringkasan: 32 lulus, 1 gagal (H2), 2 parsial (F1, O1), 3 tidak dijalankan (A2, C2, M2). Total 38 baris.** Ada 2 bug. BUG-1 memblokir S6.

**Putaran 2 (15:02–15:16 WIB, worker v775362f5, hanya secret yang berubah, bundle sama):** Riz memulihkan kredensial preview di luar `/tmp`. Yang dijalankan: G1 via bearer, kasus overlap cron Scalev, verifikasi ulang A3/L1/L2 dengan token baru, dan backfill RTS. `wrangler tail` tidak dijalankan di putaran ini karena wrangler di box belum terautentikasi. Latency dengan login tidak diulang (menunggu redeploy fix BUG-1/BUG-2). Hang 1101 di putaran ini: 0 dari semua request (`s5p2/hangstats.log`).

Catatan lingkungan:
- Egress box keluar dari colo Cloudflare **CMH (Ohio)** selama uji matrix, lalu **IAD** setelah box reboot pukul 14:53 WIB. Worker berjalan di colo itu, sedangkan DB ada di ap-southeast-1. Placement worker tidak diatur, jadi semua latency DB dari box ikut melebar.
- Box reboot pukul 14:53 WIB menghapus `/tmp`. Yang hilang: password seed, token preview, cookie sesi, dan log `wrangler tail` mentah. Ringkasan tail sudah dicatat sebelum reboot. Langkah yang perlu sesi setelah itu tidak dijalankan (lihat di bawah).

## Matrix §3

| ID | Skenario | Hasil | Bukti |
| --- | --- | --- | --- |
| A1 | Login benar, password salah, dan akun nonaktif | Lulus | Password benar → 200 + sesi OWNER. Password salah → 401. `nonaktif@uji.invalid` → 401. Catatan (perilaku lama): email huruf besar → 401, karena `lib/auth.ts:82` mencocokkan email persis. |
| A2 | Bosbot SSO | Tidak dijalankan | `BOSBOT_SSO_SECRET` tidak ada di secret preview. SSO juga hanya dipaksa di domain bosbot. Perlu uji browser dengan setup Bosbot. |
| A3 | Proteksi halaman `307` dan API `401` tanpa sesi | Lulus | 8 halaman → 307 `/login?callbackUrl=…`. 10 API GET dan 5 API POST/DELETE → 401. Diulang 15:04 WIB di v775362f5: 4 halaman → 307, 4 API GET + POST packing-scan → 401 (`s5p2/g1-tok.txt`). |
| A5 | Role dan cakupan gudang | Lulus (ada catatan) | Daftar packing, lookup, dan retur staf terbatas ke gudangnya. Lookup resi gudang B oleh staf-a → 409 "Pesanan ini untuk gudang…". penonton → 403 pada POST packing-scan dan users. staf-a → 403 pada users. Catatan (kode lama): `/api/inventory` untuk WAREHOUSE_STAFF mengembalikan semua gudang (40 baris), karena route tidak memakai scopedWarehouseId. |
| B1 | Packing-scan resi valid | Lulus | UJI-PACK-002 → 200. Stok SKU-02@A 12→11 (dicek SQL di branch). Scan kedua → 409. |
| B2 | Packing-scan resi dobel atau tidak dikenal | Lulus | Tidak dikenal → 404. Sudah discan → 409. Stok 0 (SKU-01@A) → 409 "Stok kurang". Resi kosong → 400. |
| B3 | Riwayat packing | Lulus | Daftar SCANNED (002, 004). Filter tanggal depan → 0. Endpoint stats OK. |
| C1 | Retur scan dari PendingReturn | Lulus | UJI-RESI-001 → 201. SKU-01@A 0→1. ReturnLog dibuat. Simpan kedua → 409. |
| C2 | Lookup retur live, tanpa simpan | Tidak dijalankan | Perlu resi Mengantar arsip asli yang tidak ada di PendingReturn. Seed tidak menyediakannya. |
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
| H2 | Transfer stok | **Gagal** | Create → 201 (TRF-20261126-001, SKU-03@A 13→11). Guard 403 OK. Receive → 500 "Gagal memproses transfer" dua kali (14:4x WIB). Tail: Prisma "Transaction API error: Transaction not found". Rollback bersih: B tetap 14 dan transfer tetap IN_TRANSIT. Lihat BUG-2. |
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
| M1 | Aset PWA | Lulus (ada beda perilaku) | manifest, icon-192/512, apple-touch-icon, favicon, logo.svg, apple-icon, icon.svg → 200. Beda: tanpa sesi, `/manifest.json` di prod → 307 ke login, di preview → 200, karena binding assets dilayani sebelum proxy. `StockPilot-Design-System.pdf` → 307 tanpa sesi di kedua sisi; ada tidaknya di build preview belum diverifikasi. |
| M2 | Tampilan mobile | Tidak dijalankan | Perlu browser/perangkat. |
| N1 | Log tanpa secret | Lulus (cakupan terbatas) | `wrangler tail --env preview` berjalan sepanjang uji sampai box reboot 14:53 WIB. Pindai ringkasan: 852 event, 0 nilai secret, 0 URL Mengantar. Log error hanya Prisma "Transaction not found" (create/update transfer). Event exception = hang 1101 (BUG-1). Log mentah hilang karena reboot. Tidak dipastikan apakah event Workflow ikut tertangkap tail. |
| N2 | 404 dan halaman error | Lulus (ada catatan) | Halaman tak dikenal (login) → 307 `/dashboard`; tanpa sesi → 307 login, sama dengan prod. API tak dikenal → 403 (login) / 401 (tanpa sesi, sama dengan prod). PO id salah → 404. Catatan (kode lama): JSON invalid ke packing-scan → 500 berisi pesan parser. |
| O1 | Latency | Parsial | Lihat bagian Latency. Request tanpa DB di preview jauh lebih cepat dari Vercel. Request dengan DB di preview p50 2,4 dtk / p95 7,3 dtk, belum layak. |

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
| Cron Scalev tidak hilang saat job tanggal lain masih berjalan | Tidak terbukti, ada temuan | 3 percobaan 15:02–15:04 WIB (`s5p2/g1-l5*.log/json`). Status QUEUED tidak pernah teramati: dengan toko seed off, job Scalev hanya ~5 dtk, sedangkan tiap request butuh ~4–5 dtk. Jadi uji ini kurang bermakna di seed sekarang. (1) Manual 11-23 lalu cron 11-22: job cron dibuat setelah manual selesai; cron kedua → jobId sama. (2) Cron 11-20 dikirim 1,5 dtk setelah manual 11-21, saat manual masih RUNNING → **500 "Transaction API error: Transaction not found"** (BUG-2 di transaksi `beginScalevJob`). Cron itu hilang; cron berikutnya baru jalan setelah manual selesai. (3) Cron 11-18 menang balapan (RUNNING), manual 11-19 → 409 busy (benar). Cron kedua tanggal sama → job baru `c8d3bd49…` dengan startedAt 15:03:56,515, sebelum job pertama selesai (15:03:58,288). Kemungkinan `now` diambil sebelum menunggu lock, jadi belum tentu dua job jalan bersamaan; perlu dicek di PR fix. |

`triggers.crons` tetap `[]`. Tidak ada cron yang ditambahkan.

## Latency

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

Belum diperbaiki (sesuai brief: dicatat untuk PR kecil terpisah).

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
- `/manifest.json` tanpa sesi → 200 di preview, 307 di prod (M1); beda perilaku yang tidak berbahaya.

## Sisa risiko

- BUG-1 dan BUG-2 harus beres, dan latency dengan DB harus diukur ulang dengan placement dekat Singapura, sebelum cutover S6.
- Cron Scalev saat tumpang tindih belum terbukti mengantri (QUEUED tidak teramati; satu percobaan malah 500 karena BUG-2). Perlu diuji ulang setelah fix BUG-2, idealnya dengan toko seed sync ON supaya job lebih lama.
- F1 tidak memanggil API Scalev sungguhan (toko seed off).
- E2 hanya membuktikan dry-run dipaksa. Jalur payload/kirim nyata tidak tercapai, dan memang sengaja tidak dikirim.
- Backfill RTS sudah jalan (62 halaman, 2m22s), tapi kesetaraan delete dengan Vercel belum dibandingkan. Auto-delete preview mati.
- N1 hanya mencakup event fetch yang tertangkap tail sampai 14:53 WIB. Putaran 2 tidak di-tail (wrangler belum terautentikasi).
- `INPUT_MENGANTAR_SEND_ENABLED="1"` dan `STOCKPILOT_JDM_WRITE_MODE=live` produksi wajib dikonfirmasi saat S6. Preview `"0"` dan `dry-run`.
- Seed adalah data dummy (2 gudang). Angka skip RTS besar karena itu.
- Data uji tersisa di DB branch: transfer TRF-20261126-001 IN_TRANSIT, PO-20261126-001, SO gudang B, produk UJI-SKU-91/93, ReturnLog UJI-RESI-001, job sync.
- Ada 6 objek R2 yatim di `stockpilot-inc-cache-preview/incremental-cache/Vot_RfdXKyx_dA1AvcuSN/`, dari deploy saya yang terputus. Tidak dipakai dan aman dihapus.

## Checklist uji preview

- [x] Matrix A1–O1: 32 lulus, 1 gagal, 2 parsial, 3 tidak dijalankan
- [x] Load test RTS: cursor penuh (2×), backfill, dan dobel klik lulus; kesetaraan delete vs Vercel belum
- [~] Cron manual: G1 bearer dan G2 lulus; overlap cron Scalev belum terbukti (BUG-2)
- [~] Latency p50/p95 dibanding baseline Vercel: tanpa DB lebih cepat; dengan DB gagal (BUG-1/2, placement)

### Masih perlu cek browser

- A2 SSO Bosbot (desktop dan mobile, perlu BOSBOT_SSO_SECRET dan domain bosbot)
- M2 tampilan mobile dan scan kamera (packing dan retur)
- Install PWA
- C4 unduh export CSV retur
- J1 parsing XLSX/CSV di klien
- D3 progres sync di UI setelah tab ditutup dan dibuka lagi
- Screenshot UI halaman utama

## Perbaikan di PR ini

Catatan uji di atas tidak diubah. Perbaikan kodenya masuk PR ini. Uji ulang di preview belum dijalankan (pending uji preview oleh tim).

**BUG-1.** Klien database sekarang satu per request. Tidak ada pool atau penghitung bersama di `globalThis`. Klien ditutup lewat `waitUntil` setelah body selesai, saat handler melempar, dan saat request dibatalkan (termasuk stream yang di-cancel). Workflow dan cron tetap membuat klien sendiri dan menutupnya. Penyebab yang ketemu di kode: `singleton()` menyimpan PrismaClient di `globalThis.__spDb`, pool HTTP dikumpulkan di `__spHttpPools`, dan `__spInflight` hanya turun di `finishWorkerRequest`. Request yang dibatalkan tidak sampai ke jalur itu, jadi koneksi request lain tetap dipegang. Uji ulang beban dan 0 error 1101: pending uji preview oleh tim.

**BUG-2.** `placement` di top-level, preview, dan production: `{ "region": "aws:ap-southeast-1" }`. Wrangler 4.168 menerima field `region` tanpa `mode` (format targeted). Smart placement tidak dipakai: ia butuh trafik untuk belajar dan kurang deterministik. Di jalur Workers saja, transaksi interaktif memakai `maxWait` 3000 ms dan `timeout` 8000 ms. Itu berlaku untuk setiap `prisma.$transaction` tanpa timeout sendiri, termasuk terima transfer (H2) dan `beginScalevJob` (cron Scalev yang 500 di putaran 2). Terima transfer mengirim BEGIN, sekitar 2 query per baris, update header, lalu COMMIT. Untuk 10 baris itu sekitar 24 round-trip. Setelah worker dekat Singapura, RTT yang dianggarkan 40 ms, jadi transaksi sekitar 1 detik. 8 detik menutup ekor lambat tanpa menutupi jalur lintas benua (sekitar 200 ms × 24, yang sudah melewati default 5 detik). Lock advisory Scalev menunggu di dalam transaksi yang sama, jadi timeout 5 detik bisa menggugurkan cron sebelum antrian tercatat. Jalur Vercel tetap 2000/5000 ms. Uji ulang H2 (durasi terukur di bawah timeout), cron Scalev yang tumpang tindih, dan latency DB: pending uji preview oleh tim.

**L5, startedAt cron kedua.** Bukan dua job yang jalan bersamaan. `beginScalevJob` mengunci `pg_advisory_xact_lock` di dalam transaksi, lalu membaca job RUNNING. Selagi job tanggal yang sama masih RUNNING, cron kedua memakai job itu (`start: false`). `now` yang ditulis ke `startedAt` diambil saat fungsi dipanggil, sebelum menunggu lock. Kalau job pertama sudah selesai pada saat lock didapat, baris baru dibuat dengan `startedAt` yang bisa lebih awal dari `finishedAt` job pertama. Perilaku ini tidak diubah.

**/manifest.json.** Beda 200 di preview dan 307 di Vercel datang dari migrasi, bukan dari perilaku lama matcher. Matcher proxy tidak mengecualikan `.json` (ikon `.png`/`.svg`/`.ico` dikecualikan). Tanpa `run_worker_first`, binding aset Cloudflare menjawab sebelum proxy. PR ini memasang `run_worker_first: ["/manifest.json"]` plus `html_handling` dan `not_found_handling` `none` (syarat OpenNext saat pola itu aktif) di top-level, preview, dan production, supaya proxy jalan seperti Vercel. Uji ulang paritas: pending uji preview oleh tim.

Perilaku lama tetap di luar scope: login email case-sensitive (A1), `/api/inventory` tidak memakai scope gudang untuk staf (A5), dan JSON invalid ke packing-scan membalas 500 (N2).

### Checklist uji ulang

- [ ] H2 lulus, durasi terukur di bawah timeout 8 detik — pending uji preview oleh tim
- [ ] 0 error 1101 di bawah beban — pending uji preview oleh tim
- [ ] p50/p95 request DB login ≤ 1,5× Vercel — pending uji preview oleh tim
- [ ] A2, C2, M2, dan overlap cron Scalev (QUEUED, bukan 500) tercakup — pending uji preview oleh tim
