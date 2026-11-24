@AGENTS.md

# StockPilot - Inventory Management System

## Stack
- Next.js 16, React 19, TypeScript
- Prisma + PostgreSQL (Supabase, region: Singapore)
- Tailwind CSS 4, shadcn/base-ui, Lucide icons
- NextAuth for authentication
- papaparse, xlsx

## Database
- Perubahan schema lewat file baru di `prisma/migrations/`. Jangan mengedit migration yang sudah jalan.
- Deploy production dari Git menjalankan `prisma migrate deploy` sebelum aplikasi dibangun.
- Jangan memakai `prisma db push` ke production.

## Deploy
- Hosting: Vercel (project: inventory-app)
- Domain: stockpilot.my.id
- Deploy command: `npx vercel --prod --yes`
- Selalu type-check dulu: `npx tsc --noEmit`

## UI/UX
- Semua label UI dalam Bahasa Indonesia
- Sidebar gelap "ink" (`bg-sidebar` = oklch(0.235 0.035 264)), light content area
- Toast notifications via Sonner

## Design System (Juni 2026 — "Indigo Refresh 2.0" dari Claude Design)
- Brand indigo: primary `oklch(0.52 0.18 264)` (hex `#315fcf`), neutral dingin hue 264, bg `oklch(0.984 0.004 264)`
- Font: **Plus Jakarta Sans** (`--font-sans`); angka/SKU/qty pakai JetBrains Mono (`font-mono`) biar kolom rata
- Sidebar ink: item aktif = `bg-sidebar-primary text-white font-semibold`; hover = `bg-sidebar-accent`
- Radius dasar 0.625rem (button `rounded-lg` 10px, card `rounded-xl` 14px); card = `ring-1 ring-border shadow-xs` (elevasi halus, bukan flat)
- DILARANG pakai palette Tailwind langsung (`bg-amber-100`, `text-red-600`, dll)
- Token semantik dari `globals.css`: `success`, `warning`, `danger`, `info`, `violet`, `indigo`, `orange`, `neutral` — varian:
  - base = warna teks/ikon (di atas `-muted`), `-muted` = bg lembut, `-border` = garis, `-solid` = warna mentah (dot status, accent bar, chart, bg solid + text-white)
  - Contoh badge soft: `bg-warning-muted text-warning border-warning-border` + dot `bg-warning-solid`
  - Contoh solid: `bg-danger-solid text-white`
- Badge component punya variant semantik: `success | warning | danger | info | violet | orange | neutral`
- Status PO (warna + label): PENDING_APPROVAL=violet "Menunggu Approval" → APPROVED=indigo "Siap Diorder" → ORDERED=info "Belum Bayar" → PAID=warning "Sudah Bayar" → RECEIVED=success "Diterima"; CANCELLED=neutral
- Pola halaman: stat tile (accent bar kiri 3px `-solid`, angka mono besar), tab underline (`border-b-2 border-primary` saat aktif), table header uppercase 10px tracking-wider bg-muted

## Warehouses
Kediri, Bogor, Depok

## Key Business Logic
- Mapping support bundle: 1 item Scalev/Shopee bisa map ke banyak produk (ScalevMapping, ShopeeMapping)
- `src/lib/stock-mutation.ts` — recordOutflow & recordInflow core functions
- `src/lib/upload-helpers.ts` — shared upload logic (reversal, sales upsert, outbound orders)
- `src/lib/rop.ts` — ROP calculation (Weighted Moving Average)
- `src/lib/format.ts` — shared formatDate, formatRp, todayStr
- `src/lib/nav-items.ts` — shared navigation items (sidebar + mobile)
- Upload routes di `src/app/api/upload/` (scalev, shopee, mengantar, gudang, sales)

## Conventions
- Baca `docs/ARCHITECTURE.md` untuk peta layer (`src/app/`, `src/features/`, `src/domains/`, `src/lib/`) dan batas ukuran file (≤ 450 baris).
- Jalankan `npm run check:arch` untuk memastikan tidak ada pelanggaran layer, circular dependency, atau file yang membengkak.
- API routes: Next.js App Router (`src/app/api/`) — adapter HTTP tipis
- Pages: `src/app/(app)/` (authenticated), `src/app/(auth)/` (public) — entry halaman tipis
- Feature UI: `src/features/<fitur>/`; Domain logic: `src/domains/<domain>/`; Shared UI: `src/components/`
- File naming: kebab-case for files, PascalCase for components
