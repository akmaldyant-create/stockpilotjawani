<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# AGENTS.md — StockPilot

Instruksi ini berlaku untuk seluruh repository. Tujuannya menjaga perubahan kecil, aman, dapat diverifikasi, dan sesuai operasi inventory Jawani.

## Cara kerja dan scope

- Gunakan bahasa Indonesia yang ringkas dan mudah dipahami pengguna nonteknis. Jadilah partner kritis; verifikasi asumsi dari source dan state aktual.
- Sebelum mengubah file, baca source of truth relevan, `git status`, dan diff yang sudah ada. Pertahankan perubahan user yang tidak terkait.
- Lakukan perubahan terkecil yang menyelesaikan akar masalah. Jangan menambah refactor, upgrade dependency, formatting massal, atau generated output di luar scope.
- Satu task memiliki satu outcome koheren dan branch task. Jangan menulis langsung ke `main` kecuali diminta eksplisit dan risikonya rendah.
- Jangan memakai `git reset --hard`, force-push, atau command destruktif tanpa instruksi eksplisit.
- Commit, push, PR, merge, deployment, migration production, perubahan secret, dan write ke sistem eksternal adalah izin yang berbeda.
- Jika fakta penting belum terbukti, laporkan `belum terverifikasi`; log lama, toast, atau build sukses bukan bukti state live.

## Source of truth dan kontrak inventory

- Perilaku yang diimplementasikan dibuktikan oleh source, test, schema, dan migration. Data tersimpan dibuktikan lewat readback database/API; production dibuktikan lewat Git SHA, deployment aktif, dan flow UI aktual.
- `Product.sku` dan kombinasi `Inventory(productId, warehouseId)` adalah identitas stok. Nilai stok nol adalah data valid dan tidak boleh dianggap hilang.
- Semua mutasi stok harus server-side, tercatat, dan memeriksa role serta cakupan gudang dekat query database. Menyembunyikan tombol atau mengandalkan Proxy saja bukan otorisasi.
- `WAREHOUSE_STAFF` hanya boleh menulis gudang yang ditugaskan. `STOCK_VIEWER` selalu read-only untuk seluruh gudang dan tidak boleh menerima HPP, harga beli, password, atau endpoint produk sensitif.
- Sinkronisasi, upload, packing, retur, opname, transfer, dan integrasi JDM harus idempotent atau memiliki duplicate guard. Timeout/hasil ambigu harus dipulihkan dengan readback, bukan retry write secara buta.
- StockPilot, JDM ADS, Scalev, Shopee, Mengantar, dan Supabase adalah source berbeda. Keberhasilan satu sistem tidak membuktikan sistem lain sudah berubah.

## Database, auth, dan secret

- Migration append-only, berurutan, kompatibel dengan data lama, dan diterapkan sebelum kode yang membutuhkannya. Jangan mengedit migration lama yang mungkin sudah berjalan.
- Sebelum migration, cocokkan schema source, file migration, dan ledger database target. Jangan memakai `db push` production untuk menyamarkan drift.
- Authorization wajib ditegakkan di Route Handler/DAL dekat data. Proxy hanya lapisan optimistis; response memakai DTO/`select` minimal.
- Jangan memasukkan secret, password, PIN, service-role key, token, atau nilai `.env.local` ke source, Git, screenshot, log, test fixture, atau jawaban. Key istimewa selalu server-side dan tidak memakai prefix `NEXT_PUBLIC_`.
- Jangan membaca `.env.local`, menjalankan migration remote, membuat akun production, atau menulis data production tanpa scope dan izin yang jelas.

## Verifikasi dan definition of done

- Mulai dari test paling sempit, lalu jalankan `npx tsc --noEmit`, `npm run lint`, `npm test`, dan `npm run build` sesuai risiko perubahan.
- Untuk auth/inventory, uji happy path, tanpa login, role salah, gudang salah, stok nol/minus, request langsung ke endpoint tulis, dan kegagalan refresh.
- Perubahan UI wajib dirender dan dilihat pada desktop: loading, data, kosong, error, filter, scroll, dan kontrol yang harus tersembunyi. DOM atau typecheck saja bukan bukti visual.
- Setelah deployment, ulangi readback pada URL deployment dan cocokkan sampel penting dengan API/database. Jangan menyebut `live` tanpa bukti ini.
- Laporan akhir memisahkan status code, test, database/migration, Git, deployment, dan sistem eksternal; sebutkan `tidak dilakukan` jika di luar scope.

## Cursor Cloud

- Boot tidak menyiapkan database. Tidak ada environment build yang selesai, agent memakai image default, skrip start tidak jalan, file `.env` tidak ditulis, dan PostgreSQL tidak terpasang. `.env` tetap gitignored lewat pola `.env*`. Jangan mengarah ke Supabase production.
- Jangan menjalankan `prisma migrate deploy` pada database kosong. Migration `20260803043000_add_stock_opname_one_time_correction` mengubah tabel `StockOpname` yang tidak dibuat oleh migration sebelumnya, sehingga deploy berhenti.
- Aplikasi dev dibuka di `http://localhost:3000`. Next.js menolak resource dev dari origin `127.0.0.1`.
- Akun demo `admin@inventory.app` dan tiga gudang (Kediri, Bogor, Depok) didefinisikan di `prisma/seed.ts`. Boot tidak menjalankan `prisma db push` atau seed.
