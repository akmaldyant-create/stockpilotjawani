<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md — Stokin (`stockpilotjawani`)

Aturan wajib untuk agent/AI yang bekerja di repositori **Stokin** (manajemen stok gudang, HPP, PO, packing, retur, dan ROP ekosistem Bosbot).

## Peta Dokumentasi Inti

| Dokumen | Isi |
| :--- | :--- |
| [README.md](README.md) | Ringkasan fungsi aplikasi, stack, perintah dev/tes, kontrak API JDM ADS, & indeks dokumen |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Peta layer, OpenNext Cloudflare Workers + Hyperdrive, Workflows/cron, skema Prisma, RBAC |
| [DESIGN.md](DESIGN.md) | Kontrak UI Bosbot Unified Design System (`#F6F7F9` + Stokin `#0284C7`), token semantik, status PO |
| [docs/PRODUCT-CONTEXT.md](docs/PRODUCT-CONTEXT.md) | Aturan bisnis gudang, PO, opname, transfer, packing/retur, Input Mengantar, ROP v4-D Hybrid, RBAC 42 izin |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Deploy Cloudflare Workers, migrasi Prisma production (`prisma-migrate-prod.yml`), nama env var, rollback |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Keputusan arsitektur & produk (Hyperdrive per-request, RBAC catalog, S6 cutover), status batasan |
| [HANDOFF.md](HANDOFF.md) | Status terbaru di `main`, item terbuka, dan checklist mulai sesi baru AI |

---

## Guardrail Wajib (Jangan Dilanggar)

1. **Identitas & Integritas Stok:**
   - `Product.sku` dan kombinasi `Inventory(productId, warehouseId)` adalah identitas stok. Nilai stok `0` adalah data valid dan tidak boleh dianggap hilang.
   - Semua mutasi stok wajib server-side, tercatat (`StockMovement`/`StockMutation`), dan memakai guard role + cakupan gudang dekat query database (`getAccess` / `requireApiAccess` / `can`). Menyembunyikan tombol UI atau mengandalkan `src/proxy.ts` saja bukan otorisasi.
   - Sinkronisasi, upload, packing, retur, opname, transfer, dan provisioning JDM harus idempotent atau punya duplicate guard. Timeout/respons ambigu dipulihkan via readback, bukan retry write buta.
2. **RBAC, Masking HPP & Cakupan Gudang:**
   - Otorisasi berbasis izin di `src/lib/permissions.ts` (`RoleDefinition` + `RolePermission` dengan fallback `LEGACY_ROLE_PERMISSIONS` untuk 8 key lama).
   - `cost.view` (`canViewCost`) wajib melindungi seluruh data HPP, harga beli, dan supplier pada API produk, PO, supplier, sales, mutasi, opname, retur, dan ROP (`sanitizeRopForRole`).
   - Peran ber-cakupan gudang (`warehouseScoped` / `WAREHOUSE_STAFF` / `PACKER`) tanpa `warehouse.all` hanya boleh membaca/menulis gudang yang ditugaskan (`warehouseId`). `STOCK_VIEWER` selalu read-only (`inventory` saja) dan ditolak di `/api/products`.
3. **Arsitektur & Batas Modul (`npm run check:arch`):**
   - Zero circular imports. `src/lib/` tidak mengimpor `app`/`domains`/`features`/`components`; `src/domains/` tidak mengimpor `app`/`features`/`components`; `src/components/ui/` tidak mengimpor `app`/`domains`/`features`; `src/features/` tidak mengimpor `app`.
   - Batas file non-test `.ts`/`.tsx`: soft `350` baris, hard `450` baris. File baseline di `scripts/arch-baseline.json` hanya boleh menyusut, tidak boleh bertambah.
   - Jangan menyusun `include` atau `IN (...)` besar di Cloudflare Workers (chunk id per 1000 atau query datar agar tidak memutus pesan Postgres).
4. **Database, Migrasi & Secret:**
   - Migrasi `prisma/migrations/` harus append-only, berurutan, dan **expand-first** (karena deploy Workers dan `.github/workflows/prisma-migrate-prod.yml` jalan paralel saat push ke `main` — merge migrasi dulu, baru kode pemakainya).
   - Dilarang memakai `prisma db push`, `prisma migrate reset`, atau `--accept-data-loss` ke produksi. Jangan mengedit migrasi lama yang sudah jalan.
   - `observability.traces.enabled` di `wrangler.jsonc` **wajib `false`** (API key Mengantar berada di path URL).
   - Jangan membaca `.env.local` atau menulis secret/password/token ke source, Git, log, atau `.md`.

## Verifikasi Wajib

```bash
npm run check:arch
npx tsc --noEmit
npm run lint
npm test
npm run cf:dry-run   # bila menyentuh worker/config Cloudflare
```
