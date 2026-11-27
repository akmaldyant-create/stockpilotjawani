// Resilient pager untuk Mengantar API (poll-only, flaky, pagination non-deterministic
// & duplikat-berat). Dipakai bareng oleh cron returns/sync (category=rts) dan — nanti —
// pending_pickup sync. Tujuan utama:
//   1. Tahan blip TRANSIENT (timeout/5xx/429) via retry — 1 halaman ngadat TIDAK boleh
//      nge-nol-in seluruh run (dulu: fetchPage tanpa retry → 1 throw = run batal).
//   2. 4xx di request pertama (auth/config) tetap fatal. 401/403 tetap fatal di halaman
//      mana pun. 4xx di halaman berikutnya (mis. batas page×size 1500) → hasil parsial
//      (stoppedBy=error, fetchComplete=false) supaya data yang sudah terambil tetap disimpan.
//   3. `fetchComplete` true HANYA kalau cursor habis (nextCursor "") atau halaman kosong.
//      Caller pakai ini buat nge-gate operasi destruktif (cleanup delete).
//   4. Dedup `_id` — API balikin ~88% baris duplikat per halaman.
//   5. `size` di-clamp ke MENGANTAR_MAX_PAGE_SIZE — API menolak size > 100.
//
// Paginasi (docs Get orders, https://api-public.mengantar.com/docs/):
//   query `cursor` = field response `nextCursor` (string kosong = halaman terakhir).
//   `page` diabaikan API begitu `cursor` dikirim. Tanpa courier, page×size tidak boleh
//   melewati 1500 (page 16 × size 100 ditolak 400). Kalau response tidak punya
//   `nextCursor`, fallback memecah dateRange supaya tiap pecahan di bawah 15 halaman.
//   dateRange opsional: tanpa start+end, list category mengembalikan order non-arsip
//   (~6 bulan). Fallback pecahan tanggal tanpa rentang memakai 180 hari terakhir.

export const MENGANTAR_MAX_PAGE_SIZE = 100;
export const MENGANTAR_DEFAULT_PAGE_SIZE = 50;

const DEFAULT_PAGE_TIMEOUT_MS = 12_000;
const DEFAULT_DEADLINE_MS = 240_000; // sisain ~60s headroom di bawah maxDuration=300 buat fase tulis DB
const DEFAULT_MAX_PAGES = 1000; // ceiling pengaman; terminasi normal lewat cursor habis / halaman kosong
const RETRY_ATTEMPTS = 3;
// 14 × 100 = 1400, di bawah 15 halaman × 100 dan di bawah plafon page×size 1500.
const OFFSET_PAGE_CAP = 14;
const MIN_WINDOW_MS = 1000;
const NO_CURSOR_WINDOW_MS = 180 * 24 * 60 * 60 * 1000;

export type FetchStoppedBy = "empty" | "deadline" | "maxpages" | "error";
export type MengantarFetchStrategy = "cursor" | "window";

export interface MengantarFetchStats {
  pages: number;
  fetchedRows: number;
  unique: number;
  stoppedBy: FetchStoppedBy;
  elapsedMs: number;
  strategy: MengantarFetchStrategy;
}

export interface MengantarFetchResult<T> {
  orders: T[];
  /** true hanya kalau cursor habis atau halaman kosong (coverage penuh). Jangan delete kalau false. */
  fetchComplete: boolean;
  stats: MengantarFetchStats;
}

export interface MengantarFetchOpts {
  baseUrl: string;
  apiKey: string;
  category: string;
  startDate?: Date;
  endDate?: Date;
  size?: number;
  deadlineMs?: number;
  maxPages?: number;
  pageTimeoutMs?: number;
}

interface MengantarPageBody {
  data: unknown[];
  /** null = field nextCursor tidak ada (cursor tidak tersedia). "" = halaman terakhir. */
  nextCursor: string | null;
}

export interface RunState<T extends { _id?: string }> {
  orders: T[];
  seen: Set<string>;
  fetchedRows: number;
  pages: number;
  stoppedBy: FetchStoppedBy;
  requestOrdinal: number;
  t0: number;
  deadlineMs: number;
  maxPages: number;
  pageTimeoutMs: number;
  size: number;
  baseUrl: string;
  apiKey: string;
  category: string;
  seenCursors?: Set<string>;
  onPage?: () => void | Promise<void>;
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

function readNextCursor(json: object): string | null {
  if (!Object.hasOwn(json, "nextCursor")) return null;
  const value = (json as { nextCursor?: unknown }).nextCursor;
  return typeof value === "string" ? value : null;
}

function isFatalMengantarError(error: unknown, requestOrdinal: number): boolean {
  const status = (error as { status?: number }).status;
  if (status === 401 || status === 403) return true;
  return requestOrdinal === 1 && (error as { fatal?: boolean }).fatal === true;
}

function halted(state: { stoppedBy: FetchStoppedBy }): boolean {
  return state.stoppedBy === "error" || state.stoppedBy === "deadline";
}

export function pastDeadline(state: { t0: number; deadlineMs: number }): boolean {
  return Date.now() - state.t0 > state.deadlineMs;
}

export function orderUrl(
  state: Pick<RunState<{ _id?: string }>, "baseUrl" | "apiKey" | "category" | "size">,
  range: { start?: Date; end?: Date },
  paging: { page?: number; cursor?: string },
): string {
  // new URL() me-strip whitespace/newline nyasar di baseUrl/apiKey (env kadang ada trailing \n).
  const url = new URL(`${state.baseUrl}/api/public/${state.apiKey}/order`);
  url.searchParams.set("category", state.category);
  url.searchParams.set("size", String(state.size));
  if (range.start && range.end) {
    url.searchParams.set("dateRange", JSON.stringify({
      startDate: range.start.toISOString(),
      endDate: range.end.toISOString(),
    }));
  }
  if (paging.cursor) url.searchParams.set("cursor", paging.cursor);
  else if (paging.page != null) url.searchParams.set("page", String(paging.page));
  return url.toString();
}

export function resolveWindowRange(start?: Date, end?: Date): { start: Date; end: Date } {
  if (start && end) return { start, end };
  const resolvedEnd = end ?? new Date();
  const resolvedStart = start ?? new Date(resolvedEnd.getTime() - NO_CURSOR_WINDOW_MS);
  return { start: resolvedStart, end: resolvedEnd };
}

export function absorb<T extends { _id?: string }>(state: RunState<T>, data: unknown[]): void {
  state.fetchedRows += data.length;
  for (const row of data as T[]) {
    const id = row._id;
    if (id) {
      if (state.seen.has(id)) continue;
      state.seen.add(id);
    }
    state.orders.push(row);
  }
}

// Fetch 1 halaman dengan retry. Transient (timeout/abort/network/5xx/429) → retry backoff+jitter.
// 4xx non-429 → throw `fatal` (caller yang memutuskan: halaman 1 throw, halaman berikut parsial).
async function fetchPageResilient(url: string, page: number, pageTimeoutMs: number): Promise<MengantarPageBody> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), pageTimeoutMs);
    try {
      const res = await fetch(url, { method: "GET", cache: "no-store", signal: controller.signal });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw Object.assign(new Error(`Mengantar API ${res.status}: ${body.slice(0, 200)} (page ${page})`), {
            fatal: true,
            status: res.status,
          });
        }
        throw new Error(`Mengantar API ${res.status} (page ${page})`);
      }
      const json = (await res.json()) as { success?: boolean; data?: unknown[] };
      if (json.success === false) throw new Error(`Mengantar API success=false (page ${page})`);
      return { data: json.data ?? [], nextCursor: readNextCursor(json) };
    } catch (e) {
      lastErr = e;
      if ((e as { fatal?: boolean })?.fatal) throw e;
      if (attempt < RETRY_ATTEMPTS) {
        await sleep(1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Mengantar fetch gagal (page ${page})`);
}

export async function pullPage<T extends { _id?: string }>(
  state: RunState<T>,
  url: string,
  label: number,
): Promise<{ ok: true; data: unknown[]; nextCursor: string | null } | { ok: false }> {
  state.requestOrdinal += 1;
  try {
    return { ok: true, ...(await fetchPageResilient(url, label, state.pageTimeoutMs)) };
  } catch (e) {
    if (isFatalMengantarError(e, state.requestOrdinal)) throw e;
    console.error(`[mengantar-fetch] stop page ${label}:`, e instanceof Error ? e.message : e);
    state.stoppedBy = "error";
    return { ok: false };
  }
}

export async function followCursor<T extends { _id?: string }>(
  state: RunState<T>,
  initialCursor: string,
  start?: Date,
  end?: Date,
  pageLimit: number = state.maxPages,
): Promise<string | null> {
  let cursor = initialCursor;
  const seenCursors = state.seenCursors ?? new Set<string>();
  state.seenCursors = seenCursors;
  while (state.pages < state.maxPages) {
    // pageLimit < maxPages = jeda chunk. fetchAll memakai pageLimit = maxPages, jadi tidak berhenti di sini.
    if (state.pages >= pageLimit && pageLimit < state.maxPages) return cursor;
    if (pastDeadline(state)) {
      state.stoppedBy = "deadline";
      return null;
    }
    const pulled = await pullPage(state, orderUrl(state, { start, end }, { cursor }), state.pages + 1);
    if (!pulled.ok) return null;
    state.pages += 1;
    if (state.onPage) await state.onPage();
    if (pulled.data.length === 0) {
      state.stoppedBy = "empty";
      return null;
    }
    absorb(state, pulled.data);
    if (pulled.nextCursor == null) {
      // Cursor sempat ada lalu hilang. Jangan anggap antrian sudah habis.
      state.stoppedBy = "error";
      return null;
    }
    if (pulled.nextCursor === "") {
      state.stoppedBy = "empty";
      return null;
    }
    if (seenCursors.has(pulled.nextCursor)) {
      state.stoppedBy = "error";
      return null;
    }
    seenCursors.add(pulled.nextCursor);
    cursor = pulled.nextCursor;
  }
  state.stoppedBy = "maxpages";
  return null;
}

// Offset pagination tanpa cursor. Tiap date window berhenti sebelum page 15;
// kalau masih penuh, pecah rentang tanggal dan dedupe `_id` di absorb().
export async function fetchWindow<T extends { _id?: string }>(
  state: RunState<T>,
  start: Date,
  end: Date,
): Promise<void> {
  if (halted(state)) return;
  for (let page = 1; page <= OFFSET_PAGE_CAP; page++) {
    if (state.pages >= state.maxPages) {
      state.stoppedBy = "maxpages";
      return;
    }
    if (pastDeadline(state)) {
      state.stoppedBy = "deadline";
      return;
    }
    const pulled = await pullPage(state, orderUrl(state, { start, end }, { page }), page);
    if (!pulled.ok) return;
    state.pages += 1;
    if (state.onPage) await state.onPage();
    if (pulled.data.length === 0) return;
    absorb(state, pulled.data);
    if (pulled.data.length < state.size) return;
  }

  const span = end.getTime() - start.getTime();
  const midMs = start.getTime() + Math.floor(span / 2);
  if (span <= MIN_WINDOW_MS || midMs <= start.getTime() || midMs >= end.getTime()) {
    state.stoppedBy = "maxpages";
    return;
  }
  const mid = new Date(midMs);
  await fetchWindow(state, start, mid);
  if (halted(state)) return;
  await fetchWindow(state, mid, end);
}

export async function fetchAllMengantarPages<T extends { _id?: string }>(
  opts: MengantarFetchOpts,
): Promise<MengantarFetchResult<T>> {
  const state: RunState<T> = {
    orders: [],
    seen: new Set(),
    fetchedRows: 0,
    pages: 0,
    stoppedBy: "empty",
    requestOrdinal: 0,
    t0: Date.now(),
    deadlineMs: opts.deadlineMs ?? DEFAULT_DEADLINE_MS,
    maxPages: opts.maxPages ?? DEFAULT_MAX_PAGES,
    pageTimeoutMs: opts.pageTimeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS,
    size: clampMengantarPageSize(opts.size),
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    category: opts.category,
  };
  let strategy: MengantarFetchStrategy = "cursor";

  if (pastDeadline(state) || state.maxPages < 1) {
    state.stoppedBy = pastDeadline(state) ? "deadline" : "maxpages";
  } else {
    const first = await pullPage(
      state,
      orderUrl(state, { start: opts.startDate, end: opts.endDate }, { page: 1 }),
      1,
    );
    if (first.ok) {
      state.pages = 1;
      if (first.data.length === 0) {
        state.stoppedBy = "empty";
      } else {
        absorb(state, first.data);
        if (typeof first.nextCursor === "string") {
          if (first.nextCursor === "") state.stoppedBy = "empty";
          else await followCursor(state, first.nextCursor, opts.startDate, opts.endDate);
        } else if (first.data.length < state.size) {
          state.stoppedBy = "empty";
        } else {
          strategy = "window";
          const windowRange = resolveWindowRange(opts.startDate, opts.endDate);
          await fetchWindow(state, windowRange.start, windowRange.end);
        }
      }
    }
  }

  return {
    orders: state.orders,
    fetchComplete: state.stoppedBy === "empty",
    stats: {
      pages: state.pages,
      fetchedRows: state.fetchedRows,
      unique: state.orders.length,
      stoppedBy: state.stoppedBy,
      elapsedMs: Date.now() - state.t0,
      strategy,
    },
  };
}
