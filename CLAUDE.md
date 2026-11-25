@AGENTS.md

# Stokin - Inventory Management System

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
- Domain: stokin.bosbot.id
- Deploy command: `npx vercel --prod --yes`
- Selalu type-check dulu: `npx tsc --noEmit`

## UI/UX
- Semua label UI dalam Bahasa Indonesia
- Quiet Chrome: Sidebar kiri `244px` putih (`#FFFFFF`) + border hairline, header atas `64px` putih, kanvas `#F6F7F9`
- Toast notifications via Sonner

## Design System (Bosbot Unified Design System — Stokin)
- Kanvas `--bos-bg: #F6F7F9`, permukaan kartu/sidebar `--bos-surface: #FFFFFF`, permukaan sekunder `--bos-surface-sub: #F1F3F5`, border `rgba(17, 19, 24, 0.08)`
- Primary CTA & teks utama `--bos-ink: #111318`; aksen brand Stokin (`[data-app="stokin"]`) `--bos-accent: #0284C7`, soft tint `#F0F9FF`, border `rgba(2, 132, 199, 0.22)`
- Font: **Inter** (`--font-sans`, weights `400`, `500`, `600`); angka/SKU/qty pakai **JetBrains Mono** (`font-mono`)
- Radius & ukuran: tombol `36px` (`rounded-[10px]`), small `30px` (`rounded-lg`), kartu `rounded-2xl` (`16px`) dengan `border border-border shadow-sm`, input/select `40px` (`rounded-[10px]`)
- Grid 4px & Sentence Case: tidak ada *ALL CAPS* dengan tracking lebar, tidak ada gradasi/glow dekoratif
- DILARANG pakai palette Tailwind langsung (`bg-amber-100`, `text-red-600`, dll)
- Token semantik dari `globals.css`: `success`, `warning`, `danger`, `info`, `violet`, `indigo`, `orange`, `neutral`
- Badge component punya variant semantik: `success | warning | danger | info | violet | orange | neutral`
- Status PO (warna + label): PENDING_APPROVAL=violet "Menunggu Approval" → APPROVED=indigo "Siap Diorder" → ORDERED=info "Belum Bayar" → PAID=warning "Sudah Bayar" → RECEIVED=success "Diterima"; CANCELLED=neutral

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
