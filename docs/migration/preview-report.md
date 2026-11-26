# Laporan uji preview — slice S5

Kerangka laporan. Semua hasil di bawah masih `pending`. Jangan membaca baris ini sebagai lulus atau gagal.

Uji matrix, load test RTS di preview, cron manual, dan latency dikerjakan tim di luar VM ini. Produksi tetap di Vercel. PR S5 hanya menyiapkan kode, seed, dan kerangka ini.

## Matrix §3

| ID | Skenario | Hasil | Bukti |
| --- | --- | --- | --- |
| A1 | Login benar, password salah, dan akun nonaktif | pending | pending |
| A2 | Bosbot SSO | pending | pending |
| A3 | Proteksi halaman `307` dan API `401` tanpa sesi | pending | pending |
| A5 | Role dan cakupan gudang | pending | pending |
| B1 | Packing-scan resi valid | pending | pending |
| B2 | Packing-scan resi dobel atau tidak dikenal | pending | pending |
| B3 | Riwayat packing | pending | pending |
| C1 | Retur scan dari PendingReturn | pending | pending |
| C2 | Lookup retur live, tanpa simpan | pending | pending |
| C3 | Retur case dan escape (`%`, `_`, huruf kecil) | pending | pending |
| C4 | Riwayat retur dan export | pending | pending |
| D1 | Sync RTS cursor penuh | pending | pending |
| D2 | Sync RTS dobel klik | pending | pending |
| D3 | Sync RTS tutup tab | pending | pending |
| D4 | Ringkasan Sync RTS | pending | pending |
| E1 | Input Mengantar tarik antrian | pending | pending |
| E2 | Input Mengantar kirim dry-run | pending | pending |
| E3 | Mapping handler | pending | pending |
| F1 | Sync Scalev | pending | pending |
| G1 | Cron manual | pending | pending |
| G2 | Cron tanpa bearer `401` | pending | pending |
| H1 | Stok | pending | pending |
| H2 | Transfer stok | pending | pending |
| H3 | Stock opname | pending | pending |
| H4 | Movements / mutasi | pending | pending |
| I1 | PO dan lampiran | pending | pending |
| I2 | Approval PO | pending | pending |
| J1 | Import CSV dan XLSX | pending | pending |
| J2 | Upload dan mapping SKU | pending | pending |
| K1 | CRUD dasar | pending | pending |
| K2 | Dashboard | pending | pending |
| L1 | Token JDM | pending | pending |
| L2 | Integrasi JDM | pending | pending |
| M1 | Aset PWA | pending | pending |
| M2 | Tampilan mobile | pending | pending |
| N1 | Log tanpa secret | pending | pending |
| N2 | 404 dan halaman error | pending | pending |
| O1 | Latency | pending | pending |

## RTS load test

| Item | Hasil | Bukti |
| --- | --- | --- |
| Backfill banyak halaman di preview, progres tetap terbatas, hasil delete sama | pending | pending |
| Sync cursor penuh sampai selesai | pending | pending |
| Dobel klik tetap satu job | pending | pending |

Tes unit di repo sudah memeriksa kesetaraan inti RTS dan batas ukuran progres. Itu bukan bukti load test di preview.

## Cron manual

| Item | Hasil | Bukti |
| --- | --- | --- |
| G1 trigger cron manual di preview | pending | pending |
| G2 request tanpa bearer ditolak `401` | pending | pending |
| Cron Scalev tidak hilang saat job tanggal lain masih berjalan | pending | pending |

`triggers.crons` di `wrangler.jsonc` tetap `[]` sampai cutover S6. Cron manual memakai route HTTP, bukan jadwal Cloudflare.

## Latency

Bandingkan dengan `docs/migration/baseline-vercel.json`. Angka diisi setelah pengukuran di preview.

| Metrik | Preview | Baseline Vercel | Hasil |
| --- | --- | --- | --- |
| p50 | pending | pending | pending |
| p95 | pending | pending | pending |

## Bug ditemukan

Belum ada. Isi setelah uji preview: gejala, langkah, dan apakah sudah diperbaiki.

## Sisa risiko

- `INPUT_MENGANTAR_SEND_ENABLED="1"` produksi disimpulkan dari data produksi, bukan dari env Vercel. Wajib dikonfirmasi saat cutover S6. Preview tetap `"0"`.
- `STOCKPILOT_JDM_WRITE_MODE` preview `dry-run`. Produksi di config `live`. Konfirmasi saat cutover S6.
- Cron Cloudflare masih kosong. Produksi tetap dijadwalkan Vercel.
- Tidak ada route atau domain kustom di worker.
- Seed preview adalah data dummy. Bukan salinan produksi.
- Load test RTS, cron manual, matrix, dan latency belum dijalankan di preview.

## Checklist uji preview

Belum dicentang. Menunggu uji oleh tim.

- [ ] Matrix A1–O1 — pending uji preview oleh tim
- [ ] Load test RTS — pending uji preview oleh tim
- [ ] Cron manual — pending uji preview oleh tim
- [ ] Latency p50/p95 dibanding baseline Vercel — pending uji preview oleh tim
