@AGENTS.md

# StockPilot - Inventory Management System

## Stack
- Next.js 16, React 19, TypeScript
- Prisma + PostgreSQL (Supabase, region: Singapore)
- Tailwind CSS 4, shadcn/base-ui, Lucide icons
- NextAuth for authentication
- papaparse, xlsx

## Database
- Selalu pakai `npx prisma db push` (bukan `migrate dev`, migration history drift)
- Setelah schema change: `npx prisma db push` lalu `npx prisma generate`

## Deploy
- Hosting: Vercel (project: inventory-app)
- Domain: stockpilot.my.id
- Deploy command: `npx vercel --prod --yes`
- Selalu type-check dulu: `npx tsc --noEmit`

## UI/UX
- Semua label UI dalam Bahasa Indonesia
- Dark sidebar, light content area
- Toast notifications via Sonner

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
- API routes: Next.js App Router (`src/app/api/`)
- Pages: `src/app/(app)/` (authenticated), `src/app/(auth)/` (public)
- Components: `src/components/`
- File naming: kebab-case for files, PascalCase for components
