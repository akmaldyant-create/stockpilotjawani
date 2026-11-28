import {
  absorb,
  type FetchStoppedBy,
  followCursor,
  type MengantarFetchOpts,
  type MengantarFetchResult,
  type MengantarFetchStrategy,
  orderUrl,
  pastDeadline,
  pullPage,
  resolveWindowRange,
  type RunState,
  clampMengantarPageSize,
  fetchWindow,
  MENGANTAR_DEFAULT_PAGE_SIZE,
} from "@/lib/mengantar-fetch";

export interface MengantarChunkOpts extends MengantarFetchOpts {
  /** Lanjutkan dari nextCursor chunk sebelumnya. Kosong = halaman pertama. */
  cursor?: string;
  /** `_id` yang sudah diserap chunk sebelumnya. */
  seen?: Set<string>;
  /** nextCursor yang sudah terlihat, supaya cursor berulang antar chunk tetap berhenti. */
  seenCursors?: Set<string>;
  /** Batas halaman mode cursor. Mode window tetap mengikuti maxPages. */
  pageLimit: number;
  /** Nomor request yang sudah terpakai di chunk sebelumnya. 4xx non-auth hanya fatal di request pertama seluruh run. */
  requestOrdinal?: number;
  onPage?: () => void | Promise<void>;
}

export interface MengantarChunkResult<T> extends MengantarFetchResult<T> {
  /** Ada sisa antrian. null kalau chunk ini menutup tarikan. */
  nextCursor: string | null;
  seen: Set<string>;
  seenCursors: Set<string>;
  requestOrdinal: number;
}

function rememberCursor(seenCursors: Set<string>, cursor: string): boolean {
  if (seenCursors.has(cursor)) return false;
  seenCursors.add(cursor);
  return true;
}

export async function fetchMengantarChunk<T extends { _id?: string }>(
  opts: MengantarChunkOpts,
): Promise<MengantarChunkResult<T>> {
  const seen = opts.seen ?? new Set<string>();
  const seenCursors = opts.seenCursors ?? new Set<string>();
  const state: RunState<T> = {
    orders: [],
    seen,
    fetchedRows: 0,
    pages: 0,
    stoppedBy: "empty",
    requestOrdinal: opts.requestOrdinal ?? 0,
    t0: Date.now(),
    deadlineMs: opts.deadlineMs ?? 240_000,
    maxPages: opts.maxPages ?? 1000,
    pageTimeoutMs: opts.pageTimeoutMs ?? 12_000,
    size: clampMengantarPageSize(opts.size ?? MENGANTAR_DEFAULT_PAGE_SIZE),
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    category: opts.category,
    seenCursors,
    onPage: opts.onPage,
  };
  const pageLimit = Math.max(0, Math.trunc(opts.pageLimit));
  let strategy: MengantarFetchStrategy = "cursor";
  let nextCursor: string | null = null;

  if (pastDeadline(state) || state.maxPages < 1 || pageLimit < 1) {
    state.stoppedBy = pastDeadline(state) ? "deadline" : "maxpages";
  } else if (opts.cursor) {
    nextCursor = await followCursor(state, opts.cursor, opts.startDate, opts.endDate, pageLimit);
  } else {
    const first = await pullPage(
      state,
      orderUrl(state, { start: opts.startDate, end: opts.endDate }, { page: 1 }),
      1,
    );
    if (first.ok) {
      state.pages = 1;
      if (state.onPage) await state.onPage();
      if (first.data.length === 0) {
        state.stoppedBy = "empty";
      } else {
        absorb(state, first.data);
        if (typeof first.nextCursor === "string") {
          if (first.nextCursor === "") {
            state.stoppedBy = "empty";
          } else if (!rememberCursor(seenCursors, first.nextCursor)) {
            state.stoppedBy = "error";
          } else if (pageLimit <= 1) {
            nextCursor = first.nextCursor;
          } else {
            nextCursor = await followCursor(state, first.nextCursor, opts.startDate, opts.endDate, pageLimit);
          }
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

  const paused = typeof nextCursor === "string" && nextCursor !== "";
  const stoppedBy: FetchStoppedBy = paused ? state.stoppedBy : state.stoppedBy;
  return {
    orders: state.orders,
    nextCursor: paused ? nextCursor : null,
    seen,
    seenCursors,
    requestOrdinal: state.requestOrdinal,
    fetchComplete: !paused && state.stoppedBy === "empty",
    stats: {
      pages: state.pages,
      fetchedRows: state.fetchedRows,
      unique: state.orders.length,
      stoppedBy,
      elapsedMs: Date.now() - state.t0,
      strategy,
    },
  };
}
