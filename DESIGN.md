# DESIGN.md — Stokin (`stockpilotjawani`)

Panduan visual dan komponen UI **Stokin** berdasarkan **Bosbot Unified Design System** (`Quiet Chrome` + **Stokin Sky Blue** `#0284C7`) sesuai `src/app/globals.css`, `src/app/layout.tsx`, dan `src/components/ui/`.

---

## 1. Bahasa Visual & Token (`src/app/globals.css`)

| Peran | Token / Nilai Resmi |
| :--- | :--- |
| **Kanvas (`--bos-bg`)** | `#F6F7F9` |
| **Permukaan Kartu / Sidebar (`--bos-surface`)** | `#FFFFFF` |
| **Permukaan Sekunder (`--bos-surface-sub`)** | `#F1F3F5` |
| **Border (`--bos-border`, strong)** | `rgba(17, 19, 24, 0.08)` / `rgba(17, 19, 24, 0.16)` |
| **Teks Utama & Primary CTA (`--bos-ink`)** | `#111318` (teks putih `#FFFFFF`) |
| **Aksen Brand Stokin (`[data-app="stokin"]`)** | `--bos-accent: #0284C7`, soft tint `#F0F9FF`, border `rgba(2, 132, 199, 0.22)` |
| **Tipografi** | `Inter` (`400`, `500`, `600`) untuk UI; `JetBrains Mono` (`font-mono`, `400`, `500`) untuk angka, SKU, nominal Rp, dan qty |

### Token Semantik & Larangan Palette Mentah
- **DILARANG** memakai kelas warna Tailwind mentah seperti `bg-amber-100`, `text-red-600`, atau `bg-emerald-500` secara langsung di komponen.
- Gunakan **token semantik** dari `globals.css` dan `<Badge variant="...">`:
  - `success` (`#365314` / `#ECFCCB`), `warning` (`#92400E` / `#FFFBEB`), `danger` (`#DC2626` / `#FEF2F2`), `info` (`#0369A1` / `#F0F9FF`), `violet`, `indigo`, `orange`, `neutral`.
- **Grid 4px & Sentence Case:** Tidak ada *ALL CAPS* dengan letter-spacing lebar, tidak ada gradasi atau glow dekoratif.

---

## 2. Shell, Komponen & Status PO

- **Layout Shell (`src/app/(app)/layout.tsx`):**
  - Sidebar desktop `244px` (`#FFFFFF`, border kanan hairline) dengan logo `Logo` / `LogoMark` (`#F0F9FF` squircle + ikon `#0284C7`).
  - Header sticky `64px` (`#FFFFFF`), breadcrumb otomatis (`getBreadcrumbForPath`), mobile `Sheet` nav, serta tautan `← Bosbot HQ` (`https://app.bosbot.id/`).
  - Seluruh label UI dan pesan error API ditulis dalam **Bahasa Indonesia**.
- **Ukuran Kontrol Baku (`src/components/ui/`):**
  - **Tombol:** `height 36px` (`h-9`, `rounded-[10px]`), mobile target sentuh minimal `44px` (`min-h-11`), ukuran kecil `30px` (`rounded-lg`).
  - **Kartu:** `rounded-2xl` (`16px`) dengan `border border-border shadow-sm`.
  - **Input & Select:** `height 40px`, `rounded-[10px]`.
  - **Notifikasi Toast:** via `sonner`.
- **Kontrak Badge Status Purchase Order (PO):**

| Status (`POStatus`) | Variant Badge | Label UI |
| :--- | :--- | :--- |
| `PENDING_APPROVAL` | `violet` | `Menunggu Persetujuan` |
| `APPROVED` | `indigo` | `Siap Diorder` |
| `ORDERED` | `info` | `Belum Bayar` |
| `PAID` | `warning` | `Sudah Bayar` |
| `RECEIVED` | `success` | `Diterima` |
| `CANCELLED` | `neutral` | `Dibatalkan` |

---

## 3. Aturan QA Visual

- Sebelum menyerahkan perubahan UI, verifikasi di desktop (dan mobile jika menyentuh navigasi/scan) untuk kondisi: loading, berisi data, kosong, error, filter/pencarian aktif, scroll tabel, serta pastikan kolom sensitif (HPP/harga beli/supplier) **tersembunyi total** bagi role tanpa izin `cost.view`.
