# Arsitektur Stokin (`stockpilotjawani`)

Dokumen ini adalah peta kanonik struktur kode Stokin untuk manusia dan AI. Baca dokumen ini sebelum menambah halaman, endpoint API, atau logika bisnis baru.

## Tujuan Arsitektur

- Menjaga setiap file tetap kecil dan fokus agar mudah dibaca, diuji, dan aman diubah tanpa menimbulkan regresi di fitur lain.
- Memisahkan tampilan UI, adapter HTTP API, logika bisnis/database, dan utilitas bersama secara jelas.
- Menegakkan batas arsitektur secara otomatis lewat `npm run check:arch`.

## Peta Direktori (`src/`)

- `src/app/(app)/<fitur>/page.tsx` — **Halaman tipis (entry point UI)**. Mengatur layout halaman, state tab/filter tingkat atas, dan merangkai komponen dari `src/features/<fitur>/` atau `src/components/`. Jangan menumpuk modal, tabel panjang, parser, dan helper bisnis dalam satu `page.tsx`.
- `src/app/(auth)/` — Halaman publik autentikasi.
- `src/app/api/<resource>/route.ts` — **Adapter HTTP tipis**. Tugasnya hanya: parse & validasi input (Zod), cek autentikasi/role/cakupan gudang, memanggil service di `src/domains/<domain>/`, lalu mengembalikan DTO respons minimal.
- `src/features/<fitur>/` — **Modul UI per fitur** (komponen tampilan, tabel, dialog/modal, custom hooks, tipe UI lokal fitur). Contoh: `src/features/pembelian/`, `src/features/mapping/`.
- `src/domains/<domain>/` — **Logika bisnis & akses data server-side per domain** (contoh: `products/`, `purchase-orders/`, `inventory/`, `mapping/`, `packing/`, `mengantar/`, `scalev/`, `jdm/`).
  - Pisahkan **pure functions** (aturan bisnis, kalkulasi, validasi, normalisasi) dari fungsi yang menyentuh `prisma` agar dapat diuji unit secara langsung tanpa database.
- `src/components/ui/` & `src/components/layout/` — Komponen UI generik lintas fitur (shadcn/base-ui, sidebar, shell).
- `src/lib/` — **Layer primitif & utilitas bersama lintas domain** (`prisma.ts`, `auth.ts`, `access.ts`, `format.ts`, `pagination.ts`). Logika domain baru tidak lagi ditaruh datar di `src/lib/`; tempatkan di `src/domains/<domain>/`.
- `src/hooks/` & `src/types/` — Hook dan tipe bersama lintas fitur.

## Aturan Arah Ketergantungan (Ditegakkan `npm run check:arch`)

1. **Zero circular dependencies** di seluruh `src/`.
2. `src/lib/` **tidak boleh** meng-import `src/app/`, `src/domains/`, `src/features/`, atau `src/components/`.
3. `src/domains/` **tidak boleh** meng-import `src/app/`, `src/features/`, atau `src/components/`.
4. `src/components/ui/` **tidak boleh** meng-import `src/app/`, `src/domains/`, atau `src/features/`.
5. `src/features/` **tidak boleh** meng-import `src/app/`.
6. **Batas ukuran file non-test (`.ts` / `.tsx`):**
   - Target lunak: **≤ 350 baris**
   - Batas keras: **≤ 450 baris**
   - File lama yang saat ini masih di atas 450 baris tercatat di `scripts/arch-baseline.json` dengan mekanisme **ratchet**: jumlah barisnya hanya boleh turun, **tidak boleh naik**. Setelah sebuah file dipecah hingga ≤ 450 baris, hapus dari `scripts/arch-baseline.json`. Jangan pernah menambah file baru ke baseline.

## Di Mana Menambah Fitur Baru

- **Halaman atau tab UI baru:** Buat entry tipis di `src/app/(app)/<fitur>/page.tsx`, taruh tabel/dialog/hook/komponennya di `src/features/<fitur>/`, dan pakai ulang komponen generik dari `src/components/ui/`.
- **Endpoint API baru:** Buat handler tipis di `src/app/api/<resource>/route.ts` (auth + role + cakupan gudang + validasi input), lalu panggil service di `src/domains/<domain>/`.
- **Aturan bisnis / kalkulasi / parser baru:** Tulis sebagai fungsi murni di `src/domains/<domain>/` beserta unit test `*.test.ts` yang menyertainya.
- **Desain & warna UI:** Ikuti kontrak di `CLAUDE.md` (token semantik `globals.css`, dilarang memakai palette Tailwind mentah seperti `bg-amber-100` atau `text-red-600`).

## Perintah Verifikasi

```bash
npm run check:arch   # Cek batas ukuran file (ratchet), arah layer, dan circular dependency
npx tsc --noEmit     # Type-check TypeScript
npm run lint         # ESLint
npm test             # Unit test (tsx --test)
```
