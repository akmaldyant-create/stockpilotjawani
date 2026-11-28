# Smoke test S0

Jaring regresi untuk migrasi hosting. Skrip ini tidak mengubah aplikasi. Mode default hanya membaca.

## Menjalankan

```bash
npm run smoke -- --base https://stockpilot.my.id
npm run smoke -- --base https://stockpilot.my.id --readonly
npm run smoke -- --base https://stockpilot.my.id --readonly --json /tmp/smoke.json
npm run smoke -- --base http://localhost:3000 --write
```

`--readonly` adalah default. `--json` menulis ringkasan yang sama dengan yang tercetak. Jangan commit file JSON hasil login; isi baseline yang disimpan ada di `docs/migration/baseline-vercel.json`.

Tes satuan skrip ikut `npm test`, jadi ikut terhitung di jumlah pass/fail CI yang menjalankan script itu:

```bash
npm test
```

## Akun dan database

- `SMOKE_USER` dan `SMOKE_PASS` dipakai untuk login. Nilainya tidak dicetak dan tidak masuk file `--json`.
- Kalau salah satu tidak ada, semua cek yang butuh sesi berstatus `skip` dengan catatan `SKIPPED (no creds)`. Perintahnya tetap lanjut.
- `DATABASE_URL` dipakai hanya untuk `SELECT` jumlah baris. Kalau tidak ada, cek itu `SKIPPED (no db)`.
- Jangan mengisi env lewat argumen perintah, supaya tidak masuk history shell.

## Yang dicek di `--readonly`

Tanpa sesi:

- `GET /dashboard` dan `GET /packing-scan` membalas **307** ke `/login?callbackUrl=<path>`.
- `GET /api/inventory` membalas **401** dengan body `{"error":"Unauthorized"}`.
- `GET` ketiga endpoint cron (`/api/mengantar/returns/sync`, `/api/mengantar/sync`, `/api/scalev/sync`) tanpa header `Authorization` membalas **401** yang sama. Timeout 15 detik dan tidak diulang. Body hasil sync (misalnya `upserted`) membuat cek gagal.
- `GET /login` membalas 200, lalu browser headless memastikan form email tampil.
- Ikon di `public/` yang dikecualikan matcher `src/proxy.ts` membalas 200.
- `GET /manifest.json` tanpa sesi ikut lewat proxy (ekstensi json tidak dikecualikan) sehingga **307 ke /login**. Ini perilaku kode sekarang, bukan 200.

Dengan sesi, skrip membuka halaman di matrix §3, menolak request selain `GET`/`HEAD`/`OPTIONS` (kecuali `POST /api/auth/` saat login), lalu memanggil API `GET` dan memeriksa bentuk JSON. Isi respons tidak dicetak.

## Mode `--write`

Kerangka skenario tulis matrix §3. Tidak ada request yang dikirim di S0.

Perintah ditolak (exit 2, tanpa request) kalau host-nya:

- `stockpilot.my.id`
- `www.stockpilot.my.id`
- `inventory-app-zeta-tawny.vercel.app` (domain Vercel produksi)
- `stokin.bosbot.id` dan `www.stokin.bosbot.id` (nama domain lama di dokumen repo)

URL preview `*.vercel.app` lain tidak ditolak. Menjalankan `--write` di sana tetap hanya mencetak skenario sebagai `SKIPPED (kerangka S0, belum dijalankan)`.

## Jumlah baris

Snapshot di `docs/migration/baseline-vercel.json` berasal dari SELECT Riz pada 26 Nov 2026 02:08:39 WIB. Sync RTS dan scan retur menggeser `PendingReturn` yang belum diterima. Import dan CRUD menggeser `Product`. Smoke membandingkan dengan toleransi, bukan angka persis:

| Field | Batas |
|---|---|
| Product total dan aktif | ±50 |
| Warehouse total dan aktif | ±0 (sync dan scan tidak menambah gudang) |
| PendingReturn belum diterima, total | ± max(20, 25% snapshot) |
| PendingReturn per gudang | ± max(3, 50% snapshot gudang itu) |

Contoh dari snapshot 75 / Bogor 4 / Depok 15 / Kediri 56: total lolos sampai selisih 20, Bogor sampai 3, Depok sampai 8, Kediri sampai 28.

## Browser

Playwright headless memakai Chrome yang sudah terpasang (`channel: "chrome"`). Kalau tidak ada, skrip mencoba Chromium bawaan Playwright (`npx playwright install chromium`).
