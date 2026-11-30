This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).
Peta arsitektur: [ARCHITECTURE.md](ARCHITECTURE.md).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Katalog SKU read-only untuk JDM ADS

StockPilot menyediakan tampilan katalog minimal melalui
`GET /api/products?view=sku-catalog`. Respons hanya berisi SKU dan metadata
paginasi; produk aktif maupun nonaktif ikut diperiksa agar SKU lama tidak
digunakan ulang.

Simpan `STOCKPILOT_READONLY_TOKEN` sebagai secret hosting StockPilot. JDM ADS
harus menyimpan nilai yang sama pada secret `STOCKPILOT_API_TOKEN`. Token ini
tidak boleh diberi prefix `NEXT_PUBLIC_`, ditaruh di Git, atau digunakan untuk
endpoint selain `GET /api/products`.

Contoh pemeriksaan server-to-server:

```text
GET /api/products?view=sku-catalog&search=VMW&limit=500&page=1
Authorization: Bearer <secret>
```

`CRON_SECRET` hanya berlaku untuk endpoint GET cron yang dikenal dan tidak lagi
menjadi bypass global untuk API StockPilot.

## Pencarian produk read-only untuk JDM ADS

Kolom cari produk memakai token yang sama dengan katalog SKU:

```text
GET /api/products?view=sku-search&q=bexo&limit=20
Authorization: Bearer <secret>
```

`q` dicari tanpa membedakan huruf besar/kecil pada SKU dan nama. SKU yang diawali
`q` diurutkan lebih dulu, lalu SKU atau nama yang hanya mengandung `q`. `limit`
bawaan 20 dan maksimum 50. `q` kosong atau kurang dari 2 karakter mengembalikan
`items` kosong tanpa query database.

Produk nonaktif ikut dikirim dengan `isActive: false`. `parentSku` adalah nilai
kolom produk; kosong menjadi `null`. `hpp` memakai prioritas yang sama dengan
biaya reporting iklan saat ini: `manualHpp`, lalu rata-rata tertimbang pembelian
(PO diterima, atau PO selain dibatalkan bila belum ada penerimaan), lalu
`initialHpp`. Nilai kosong atau 0 dilewati, jadi `hpp` dan `hppSource` `null`
hanya bila ketiga sumber kosong atau 0.

```json
{
  "items": [
    {
      "sku": "KCM-BXO-CM-3040",
      "name": "Bexo cokelat",
      "parentSku": "KCM-BXO",
      "hpp": 24000,
      "hppSource": "manual",
      "isActive": true
    }
  ]
}
```

`hppSource` hanya `"manual"`, `"purchase_avg"`, `"initial"`, atau `null`.

## Provisioning produk dari JDM ADS

JDM ADS membuat SKU fisik dan komposisi offer Scalev melalui endpoint khusus
`POST /api/integrations/jdm/product-provisioning`. Endpoint ini memakai secret
server-side `STOCKPILOT_JDM_WRITE_TOKEN`, idempotency key, validasi konflik SKU,
dan satu transaksi database. SKU offer Scalev bersifat virtual dan tidak dibuat
sebagai `Product` fisik.

Mode default adalah `STOCKPILOT_JDM_WRITE_MODE=dry-run`. Aktifkan nilai `live`
hanya setelah migration dan secret kedua aplikasi sudah diverifikasi. Prioritas
HPP untuk reporting adalah `manualHpp` Finance, lalu HPP tertimbang PO, lalu
`initialHpp` dari JDM ADS.

## HPP historical read-only untuk Advertising Profit

Caller reporting dapat meminta HPP pada tanggal bisnis tertentu:

```text
GET /api/products?view=ads-reporting-costs&asOf=2026-08-10&page=1&limit=500
Authorization: Bearer <secret>
```

`asOf` wajib berupa tanggal kalender `YYYY-MM-DD` dan mencakup penerimaan PO
sampai akhir hari tersebut di zona Asia/Jakarta. Respons produk tetap membawa
`hpp` untuk kompatibilitas, tetapi pada request historical nilainya selalu sama
dengan `cost.value` dan disertai bukti kualitas:

```json
{
  "sku": "KCM-BXO-CM-3040",
  "parentSku": "KCM-BXO",
  "name": "BEXO LENS - COKELAT MUDA - 30-40 (+1)",
  "hpp": 24000,
  "cost": {
    "value": 24000,
    "asOf": "2026-08-10",
    "source": "received",
    "quality": "reconstructed",
    "sourceRef": "stockpilot-cost-v1:received:<sha256>"
  }
}
```

Urutan historical adalah weighted PO `RECEIVED` sampai `asOf`, lalu
`manual_current`, PO `committed`, dan `initial`. Hanya `received` berkualitas
`reconstructed`; fallback bernilai memakai `estimated`. Jika tidak ada biaya,
`value` tetap `null` dengan source/quality `missing`, bukan nol. `sourceRef`
adalah hash deterministik dari tanggal dan bukti biaya yang benar-benar dipakai.
Baris penerimaan berkuantitas nol tidak ikut pembobotan. PO yang baru diterima
setelah cutoff atau tidak memiliki `receivedDate` tetap dapat menjadi
`committed/estimated` berdasarkan tanggal approval/order dan kuantitas yang
disetujui, tanpa membocorkan kuantitas penerimaan aktual setelah `asOf`.

Caller tanpa parameter `asOf` tetap menerima kontrak lama persis tanpa properti
`cost`, termasuk prioritas HPP current yang sudah berlaku. Kedua mode endpoint
ini hanya menjalankan query baca dan tidak mengubah produk, stok, mapping, PO,
atau order.
