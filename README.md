This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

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
