# Inventaris env S1

Sumber: `rg -n "process\.env\." src` (nama dan file pemakai saja, tanpa nilai).
Skrip di `scripts/` tidak diubah di S1 dan tetap membaca env saat skrip itu jalan.

## Beda nama

| Yang dipakai kode | Jangan disamakan dengan | Catatan |
| --- | --- | --- |
| `SCALEV_API_URL` | `SCALEV_BASE_URL` | Kode tidak membaca `SCALEV_BASE_URL`. Pola Mengantar memakai `MENGANTAR_BASE_URL`; Scalev memakai `SCALEV_API_URL`. |
| `BOSBOT_SSO_SECRET` | `NEXTAUTH_SECRET` | Rahasia HS256 SSO Bosbot HQ (`.bosbot.id`), sudah lewat `getBosbotSsoSecret()`. Cookie `bosbot_sso` (`BOSBOT_SSO_COOKIE`) bukan env. |
| `DIRECT_URL` | `DATABASE_URL` | Hanya di `prisma/schema.prisma` (`directUrl = env("DIRECT_URL")`) dan `.env.example`. Tidak ada `process.env.DIRECT_URL` di `src`. |

## Getter lazy

Konstanta top-level yang dulu menangkap env saat import sekarang dibaca saat dipanggil. Fallback di bawah sama dengan ekspresi lama. Bukti: `src/lib/env-getters.test.ts`.

| Getter | Env | Sebelum (top-level) | Sesudah |
| --- | --- | --- | --- |
| `getScalevConfig().apiUrl` | `SCALEV_API_URL` | `?.replace(/\\n$/, "").trim() ?? "https://api.scalev.com/v3"`. String kosong tetap kosong (`??`, bukan `||`). | Sama. Pemakai: `src/lib/scalev-config.ts`, dipanggil dari `src/lib/scalev-client.ts`. |
| `getScalevConfig().token` | `SCALEV_API_KEY` | `?.replace(/\\n$/, "").trim()`, tanpa default. Tidak ada → `undefined`. `""` tetap `""`. | Sama. |
| `getMengantarConfig().apiKey` | `MENGANTAR_API_KEY` | `?.replace(/\\n$/, "").trim() ?? ""` | Sama. Pemakai: `src/lib/mengantar-config.ts`, dipanggil dari `src/lib/mengantar-create.ts`. |
| `getMengantarConfig().baseUrl` | `MENGANTAR_BASE_URL` | `?.replace(/\\n$/, "").trim() ?? ""` | Sama. |
| `createDb` / `getDb` | `DATABASE_URL` | `datasourceUrl: process.env.DATABASE_URL`, tanpa URL cadangan. | Sama, dibaca saat client dibuat (`src/lib/prisma.ts`). |
| `createDb` | `NODE_ENV` | `development` → log `["query"]`, selain itu `["error"]`. | Sama. |
| singleton `getDb` | `NODE_ENV` | `!== "production"` menyimpan client di `globalThis`. Produksi memakai singleton modul, tidak menulis `globalThis`. | Sama. |
| `getBosbotSsoSecret()` | `BOSBOT_SSO_SECRET` | Sudah fungsi. `.trim()`, kosong atau tidak ada → `null` (SSO mati). | Tidak diubah. `src/lib/bosbot-sso.ts`. |

## Sudah dibaca saat panggilan

Env ini tidak ditangkap saat import. Fallback tidak diubah.

| Env | Fallback yang sekarang aktif | File pemakai |
| --- | --- | --- |
| `MENGANTAR_API_KEY` | Tidak ada default (nilai env apa adanya, boleh `undefined`). | `src/app/api/mengantar/sync/route.ts`, `src/lib/rts-sync.ts`, `src/lib/rts-single-lookup.ts` (boleh ditimpa argumen). Create order memakai getter di atas. |
| `MENGANTAR_BASE_URL` | Sama seperti API key. | `src/app/api/mengantar/sync/route.ts`, `src/lib/rts-sync.ts`, `src/lib/rts-single-lookup.ts`. |
| `CRON_SECRET` | Route GET cron (`returns/sync`, `mengantar/sync`, `scalev/sync`): tidak ada secret → request diizinkan (`if (!secret) return true`, komentar kode: dev tanpa secret = allowed). `src/lib/server-api-auth.ts`: tidak ada secret → bearer tidak cocok (bukan bypass proxy). | `src/app/api/mengantar/returns/sync/route.ts`, `src/app/api/mengantar/sync/route.ts`, `src/app/api/scalev/sync/route.ts`, `src/lib/server-api-auth.ts` |
| `HEALTHCHECK_RETURNS_URL` | Tidak ada URL cadangan. Ping hanya kalau terisi. | `src/app/api/mengantar/returns/sync/route.ts` |
| `INPUT_MENGANTAR_SEND_ENABLED` | Kirim sungguhan hanya kalau persis `"1"`. Selain itu dry-run. | `src/app/api/input-mengantar/send/route.ts` |
| `STOCK_GATE` | Kill-switch hanya kalau persis `"off"`. Nilai lain, termasuk tidak di-set, tidak mematikan gerbang lewat env. | `src/lib/stock-gate.ts`, `src/app/api/inventory/stock-gate/route.ts` |
| `STOCKPILOT_READONLY_TOKEN` | Tidak ada default. Kosong → bukan request read-only. | `src/lib/server-api-auth.ts` |
| `STOCKPILOT_JDM_WRITE_TOKEN` | Tidak ada default. Kosong → bukan request provisioning. | `src/lib/server-api-auth.ts` |
| `STOCKPILOT_JDM_WRITE_MODE` | Hanya persis `"live"` yang live. Selain itu, termasuk tidak di-set, `"dry-run"`. | `src/lib/jdm-product-provisioning.ts` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Tidak ada default. Salah satu kosong → throw. Cache client di `globalThis` hanya jika `NODE_ENV !== "production"`. | `src/lib/supabase.ts` |
| `NEXTAUTH_SECRET` | Tidak ada default. Diteruskan ke `getToken`. | `src/proxy.ts` |
| `NODE_ENV` | Lihat baris Prisma dan Supabase di atas. | `src/lib/prisma.ts`, `src/lib/supabase.ts` |

## File test

Hanya mengatur nama env untuk tes. Bukan konfigurasi aplikasi.

| Env | File |
| --- | --- |
| `DATABASE_URL` | `src/lib/prisma.test.ts` |
| `SCALEV_API_URL`, `SCALEV_API_KEY` | `src/lib/env-getters.test.ts`, `src/lib/scalev-client.test.ts` (`SCALEV_API_KEY`) |
| `MENGANTAR_API_KEY`, `MENGANTAR_BASE_URL` | `src/lib/env-getters.test.ts`, `src/lib/rts-sync.test.ts` |
| `BOSBOT_SSO_SECRET` | `src/lib/env-getters.test.ts` |
| `STOCKPILOT_READONLY_TOKEN` | `src/lib/products-route-access.test.ts`, `src/lib/server-api-auth.test.ts`, `src/lib/sku-search.test.ts` |
| `CRON_SECRET`, `STOCKPILOT_JDM_WRITE_TOKEN` | `src/lib/server-api-auth.test.ts` |
| `STOCKPILOT_JDM_WRITE_MODE` | `src/lib/jdm-product-provisioning.test.ts` |
