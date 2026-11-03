// Resilient pager untuk Mengantar API (poll-only, flaky, pagination non-deterministic
// & duplikat-berat). Dipakai bareng oleh cron returns/sync (category=rts) dan — nanti —
// pending_pickup sync. Tujuan utama:
//   1. Tahan blip TRANSIENT (timeout/5xx/429) via retry — 1 halaman ngadat TIDAK boleh
//      nge-nol-in seluruh run (dulu: fetchPage tanpa retry → 1 throw = run batal).
//   2. BERISIK pas error PERSISTEN (4xx auth/config) — throw, jangan diam-diam half-sync.
//   3. `fetchComplete` JUJUR: true HANYA kalau loop berhenti karena empty page (coverage
//      penuh). Caller pakai ini buat nge-gate operasi destruktif (cleanup delete).
//   4. Dedup `_id` — API balikin ~88% baris duplikat per halaman.
//   5. `size` di-clamp ke MENGANTAR_MAX_PAGE_SIZE — API menolak size > 100
//      ("size must not exceed 100; use cursor to fetch the next page").

export const MENGANTAR_MAX_PAGE_SIZE = 100;
export const MENGANTAR_DEFAULT_PAGE_SIZE = 50;

const DEFAULT_PAGE_TIMEOUT_MS = 12_000;
const DEFAULT_DEADLINE_MS = 240_000; // sisain ~60s headroom di bawah maxDuration=300 buat fase tulis DB
const DEFAULT_MAX_PAGES = 1000; // ceiling pengaman; terminasi normal lewat empty-page
const RETRY_ATTEMPTS = 3;

export type FetchStoppedBy = "empty" | "deadline" | "maxpages" | "error";

export interface MengantarFetchStats {
  pages: number;
  fetchedRows: number;
  unique: number;
  stoppedBy: FetchStoppedBy;
  elapsedMs: number;
}

export interface MengantarFetchResult<T> {
  orders: T[];
  /** true HANYA kalau berhenti di empty page (coverage penuh). Jangan delete kalau false. */
  fetchComplete: boolean;
  stats: MengantarFetchStats;
}

export interface MengantarFetchOpts {
  baseUrl: string;
  apiKey: string;
  category: string;
  startDate: Date;
  endDate: Date;
  size?: number;
  deadlineMs?: number;
  maxPages?: number;
  pageTimeoutMs?: number;
}

/** Clamp page size ke batas API Mengantar (1..100). Default 50. */
export function clampMengantarPageSize(size?: number): number {
  const raw =
    size == null || !Number.isFinite(size)
      ? MENGANTAR_DEFAULT_PAGE_SIZE
      : Math.trunc(size);
  if (raw < 1) return 1;
  return Math.min(raw, MENGANTAR_MAX_PAGE_SIZE);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Fetch 1 halaman dengan retry. Transient (timeout/abort/network/5xx/429) → retry backoff+jitter.
// 4xx non-429 → throw `fatal` langsung (auth/config error harus muncul). success=false → retryable.
async function fetchPageResilient(url: string, page: number, pageTimeoutMs: number): Promise<unknown[]> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), pageTimeoutMs);
    try {
      const res = await fetch(url, { method: "GET", cache: "no-store", signal: controller.signal });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw Object.assign(new Error(`Mengantar API ${res.status}: ${body.slice(0, 200)} (page ${page})`), { fatal: true });
        }
        throw new Error(`Mengantar API ${res.status} (page ${page})`);
      }
      const json = (await res.json()) as { success?: boolean; data?: unknown[] };
      if (json.success === false) throw new Error(`Mengantar API success=false (page ${page})`);
      return json.data ?? [];
    } catch (e) {
      lastErr = e;
      if ((e as { fatal?: boolean })?.fatal) throw e; // non-retryable
      if (attempt < RETRY_ATTEMPTS) {
        await sleep(1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Mengantar fetch gagal (page ${page})`);
}

export async function fetchAllMengantarPages<T extends { _id?: string }>(
  opts: MengantarFetchOpts,
): Promise<MengantarFetchResult<T>> {
  const { baseUrl, apiKey, category, startDate, endDate } = opts;
  const size = clampMengantarPageSize(opts.size);
  const deadlineMs = opts.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const maxPages = opts.maxPages ?? DEFAULT_MAX_PAGES;
  const pageTimeoutMs = opts.pageTimeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS;
  const dateRange = JSON.stringify({ startDate: startDate.toISOString(), endDate: endDate.toISOString() });

  const t0 = Date.now();
  const seen = new Set<string>();
  const orders: T[] = [];
  let fetchedRows = 0;
  let pages = 0;
  let stoppedBy: FetchStoppedBy = "maxpages";

  for (let page = 1; page <= maxPages; page++) {
    if (Date.now() - t0 > deadlineMs) { stoppedBy = "deadline"; break; }
    // new URL() me-strip whitespace/newline nyasar di baseUrl/apiKey (env kadang ada trailing \n).
    const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
    url.searchParams.set("category", category);
    url.searchParams.set("page", String(page));
    url.searchParams.set("size", String(size));
    url.searchParams.set("dateRange", dateRange);

    let data: unknown[];
    try {
      data = await fetchPageResilient(url.toString(), page, pageTimeoutMs);
    } catch (e) {
      if ((e as { fatal?: boolean })?.fatal) throw e; // 4xx auth/config — surface loud
      // Non-fatal: 1 halaman habis retry. Jangan crash seluruh run — degrade ke partial
      // (fetchComplete=false → cleanup di-skip). Run berikutnya nyusul.
      console.error(`[mengantar-fetch] give up page ${page} setelah retry:`, e instanceof Error ? e.message : e);
      stoppedBy = "error";
      break;
    }
    pages = page;
    if (data.length === 0) { stoppedBy = "empty"; break; }
    fetchedRows += data.length;
    for (const o of data as T[]) {
      const id = o._id;
      if (id) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      orders.push(o);
    }
  }

  return {
    orders,
    fetchComplete: stoppedBy === "empty",
    stats: { pages, fetchedRows, unique: orders.length, stoppedBy, elapsedMs: Date.now() - t0 },
  };
}
