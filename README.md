# Stokin (`stockpilotjawani`)

Aplikasi manajemen inventaris gudang, **HPP**, **Purchase Order**, **Input Mengantar**, **Scan Packing & Retur**, dan perhitungan **ROP** untuk ekosistem **Bosbot** (`stokin.bosbot.id` / `stockpilot.my.id`).

---

## 1. Peran dalam Ekosistem Bosbot

- **Bosbot HQ (`app.bosbot.id`):** Sumber SSO tunggal (`bosbot_sso`) dan penugasan peran (`GET /api/bosbot/roles`).
- **Gacor (`jdm-ads`):** Mengambil katalog & HPP historis Stokin (`GET /api/products?view=sku-catalog|sku-search|ads-reporting-costs`), membuat SKU/bundle baru (`POST /api/integrations/jdm/product-provisioning`), dan memberi sinyal performa iklan ke mesin **ROP v4-D** Stokin (`/api/ads-reporting/rop-signals`).
- **Scalev & Mengantar:** Sinkronisasi penjualan harian (`03:00 WIB`), tarik order `in_process` untuk kirim resi ke Mengantar, sinkronisasi pickup (`03:15 WIB`), dan tarik daftar retur RTS (`07:00 WIB`).

---

## 2. Tech Stack

- **Framework:** Next.js 16.4.6 (App Router) + React 19 + TypeScript 5
- **Runtime & Hosting:** Cloudflare Workers via `@opennextjs/cloudflare` + Hyperdrive + 4 Cloudflare Workflows (`worker.ts`, `wrangler.jsonc`)
- **Database:** PostgreSQL (Supabase, region `ap-southeast-1`) lewat Prisma 6 (`@prisma/adapter-pg`)
- **Storage Lampiran:** Supabase Storage bucket `po-attachments`
- **UI:** Tailwind CSS v4 + shadcn (`base-nova` / `@base-ui/react`) + Lucide + Sonner
- **Auth:** NextAuth v4 (`credentials` + `bosbot-sso`) + mesin izin 42-key (`RoleDefinition` & `RolePermission`)

---

## 3. Perintah Pengembangan & Verifikasi

```bash
# Development lokal
npm run dev

# Cek arsitektur, typecheck, lint, dan unit test
npm run check:arch
npx tsc --noEmit
npm run lint
npm test

# Build & validasi bundle Cloudflare Workers
npm run cf:build
npm run cf:dry-run

# Smoke test regresi (lihat scripts/smoke/README.md)
npm run smoke
```

---

## 4. Indeks Dokumentasi

- [AGENTS.md](AGENTS.md) — Aturan wajib AI, kontrak stok/RBAC/migrasi, dan perintah verifikasi
- [ARCHITECTURE.md](ARCHITECTURE.md) — Struktur direktori, Workers/Hyperdrive/Workflows, skema Prisma, auth & endpoint
- [DESIGN.md](DESIGN.md) — Bosbot Unified Design System (`#F6F7F9` + Stokin `#0284C7`), token semantik & status PO
- [docs/PRODUCT-CONTEXT.md](docs/PRODUCT-CONTEXT.md) — Aturan bisnis gudang, PO, opname, transfer, Mengantar, ROP v4-D, integrasi JDM, & RBAC
- [docs/RUNBOOK.md](docs/RUNBOOK.md) — Deploy Cloudflare Workers, migrasi produksi (`prisma-migrate-prod.yml`), cron, daftar nama env var, & rollback
- [docs/DECISIONS.md](docs/DECISIONS.md) — Keputusan teknis & produk terkini (Hyperdrive, RBAC Fase 1a–1c, cutover Cloudflare, batasan terbuka)
- [HANDOFF.md](HANDOFF.md) — Status estafet sesi terbaru, cadangan stash lokal, dan checklist mulai kerja AI
