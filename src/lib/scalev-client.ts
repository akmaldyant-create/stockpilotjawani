import { getScalevConfig } from "@/lib/scalev-config";
// Client untuk Scalev REST API v3 (api.scalev.com/v3).
// Auth: static Bearer SCALEV_API_KEY. Stateless — tidak ada session.
//
// History: dulu kita pakai MCP transport via mcp.scalev.id/mcp. Scalev rebrand
// .id → .com dan endpoint MCP lama dimatikan tanpa redirect (cert expired → 526).
// Endpoint MCP baru (mcp.scalev.com/mcp) pakai OAuth Dynamic Client Registration
// yang butuh browser flow — tidak cocok untuk cron Vercel server-to-server.
// Solusi: skip MCP, call REST v3 langsung. Token sama, transport beda.

const ORDER_PAGE_SIZE = 25;
// `variants` membawa variant_unique_id stabil; `final_variants` tetap diminta
// sebagai fallback kalau API tidak mengembalikan detail variants.
const ORDER_COLUMNS =
  "order_id,final_variants,variants,store,status,confirmed_time,platform";
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const FALLBACK_MAX_PAGES = 500;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export type ScalevStoreRaw = {
  id: number;
  business_id: number;
  name: string;
  logo?: string | null;
  custom_domain?: { id: number; full_url: string; is_verified: boolean } | null;
};

export type ScalevOrderVariantDetail = {
  product?: number;
  quantity?: number;
  variant?: number;
  variant_unique_id?: string;
};

export type ScalevOrderRaw = {
  id: number; // Scalev internal order ID — pakai sebagai dedup key
  order_id: string; // human readable
  status: string;
  confirmed_time: string | null;
  platform?: string;
  final_variants?: Record<string, number>; // variantName → qty
  // Detail per nama item: product id + variant id stabil dari Scalev.
  variants?: Record<string, ScalevOrderVariantDetail>;
  store?: { id: number; name: string };
};

type ScalevPage<T> = {
  data: T[];
  is_paginated: boolean;
  has_next: boolean;
  has_previous: boolean;
  next_cursor: string | null;
  previous_cursor: string | null;
  page_size: number;
};

class ScalevError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = "ScalevError";
  }
}

function isTransientScalevError(error: unknown): error is ScalevError {
  if (!(error instanceof ScalevError)) return false;
  return error.status === 408 || error.status === 425 || error.status === 429 || (error.status ?? 0) >= 500;
}

function authHeaders(): HeadersInit {
  const { token } = getScalevConfig();
  if (!token) throw new ScalevError("SCALEV_API_KEY belum di-set di env");
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
}

async function apiGet<T>(
  path: string,
  query: Record<string, string | number | undefined>,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<T> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v == null) continue;
    params.set(k, String(v));
  }
  const url = `${getScalevConfig().apiUrl}${path}${params.size > 0 ? `?${params.toString()}` : ""}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: authHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new ScalevError(
      isTimeout
        ? `Scalev API ${path} timeout setelah ${timeoutMs}ms`
        : `Scalev API ${path} gagal terhubung: ${error instanceof Error ? error.message : "Unknown"}`,
      isTimeout ? 408 : 503
    );
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 401 || res.status === 403) {
      throw new ScalevError(
        `Scalev API auth gagal HTTP ${res.status} — cek SCALEV_API_KEY di env. ${body.slice(0, 200)}`,
        res.status
      );
    }
    throw new ScalevError(`Scalev API ${path} HTTP ${res.status}: ${body.slice(0, 200)}`, res.status);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new ScalevError(`Scalev API ${path} mengembalikan JSON tidak valid`, 502);
  }
}

async function apiPostJson<T>(
  path: string,
  body: unknown,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${getScalevConfig().apiUrl}${path}`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new ScalevError(
      isTimeout
        ? `Scalev API ${path} timeout setelah ${timeoutMs}ms`
        : `Scalev API ${path} gagal terhubung: ${error instanceof Error ? error.message : "Unknown"}`,
      isTimeout ? 408 : 503
    );
  }

  const text = await res.text().catch(() => "");
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new ScalevError(
        `Scalev API auth gagal HTTP ${res.status} — cek scope order:change_status. ${text.slice(0, 200)}`,
        res.status
      );
    }
    throw new ScalevError(`Scalev API ${path} HTTP ${res.status}: ${text.slice(0, 200)}`, res.status);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ScalevError(`Scalev API ${path} mengembalikan JSON tidak valid`, 502);
  }
}

type ScalevOrderStatusChange = {
  id: string;
  order_id?: string;
  status?: string;
};

type ChangeOrderStatusResponse = {
  data?: ScalevOrderStatusChange[];
  is_paginated?: false;
};

/**
 * Ubah status order Scalev menjadi shipped dan kembalikan hanya ID yang dikonfirmasi
 * shipped oleh response API. Endpoint menerima UUIDv7 canonical maupun ID angka legacy.
 */
export async function changeScalevOrdersToShipped(orderIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(orderIds.map((id) => String(id).trim()).filter(Boolean))];
  if (ids.length === 0) return new Set();

  const response = await apiPostJson<ChangeOrderStatusResponse>("/orders/change-status", {
    ids,
    status: "shipped",
    by: "StockPilot Input Mengantar",
  });
  const requested = new Set(ids);
  return new Set(
    (Array.isArray(response.data) ? response.data : [])
      .filter((row) => row?.status === "shipped" && requested.has(String(row.id)))
      .map((row) => String(row.id)),
  );
}

export async function listStores(
  opts: { search?: string; page_size?: number } = {}
): Promise<ScalevStoreRaw[]> {
  const all: ScalevStoreRaw[] = [];
  let nextCursor: string | undefined;
  while (true) {
    const page = await apiGet<ScalevPage<ScalevStoreRaw>>("/business-stores/simplified", {
      page_size: opts.page_size ?? 25,
      search: opts.search,
      next_cursor: nextCursor,
    });
    all.push(...page.data);
    if (!page.has_next || !page.next_cursor || page.data.length === 0) break;
    nextCursor = page.next_cursor;
  }
  return all;
}

type ListOrdersOptions = {
  store_id?: number; // optional — kalau dikosongin, return semua store user
  confirmed_time_since?: string; // ISO 8601
  confirmed_time_until?: string;
  status?: string;
  product_id?: string;
};

export type ListOrdersResult = {
  orders: ScalevOrderRaw[];
  strategy: "cursor" | "verified_unfiltered_cursor_fallback";
  apiRequests: number;
  fallbackPages: number;
  retries: number;
};

type FetchTracker = {
  apiRequests: number;
  fallbackPages: number;
  retries: number;
};

function orderQuery(opts: ListOrdersOptions, nextCursor?: string) {
  return {
    page_size: ORDER_PAGE_SIZE,
    columns: ORDER_COLUMNS,
    is_probably_spam: "false",
    store_id: opts.store_id != null ? String(opts.store_id) : undefined,
    status: opts.status,
    product_id: opts.product_id,
    confirmed_time_since: opts.confirmed_time_since,
    confirmed_time_until: opts.confirmed_time_until,
    next_cursor: nextCursor,
  };
}

async function fetchOrderPage(
  opts: ListOrdersOptions,
  tracker: FetchTracker,
  nextCursor?: string,
  retryCount = 0
): Promise<ScalevPage<ScalevOrderRaw>> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryCount; attempt++) {
    tracker.apiRequests++;
    try {
      return await apiGet<ScalevPage<ScalevOrderRaw>>("/orders", orderQuery(opts, nextCursor));
    } catch (error) {
      lastError = error;
      if (!isTransientScalevError(error) || attempt === retryCount) throw error;
      tracker.retries++;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw lastError;
}

export function dedupeScalevOrdersByExternalId(orders: ScalevOrderRaw[]): ScalevOrderRaw[] {
  const byId = new Map<string, ScalevOrderRaw>();
  for (const order of orders) {
    const key = order.id != null ? String(order.id) : order.order_id;
    if (!byId.has(key)) byId.set(key, order);
  }
  return [...byId.values()];
}

async function fetchOrdersByCursor(opts: ListOrdersOptions, tracker: FetchTracker): Promise<ScalevOrderRaw[]> {
  const all: ScalevOrderRaw[] = [];
  let nextCursor: string | undefined;
  const seenCursors = new Set<string>();
  while (true) {
    const page = await fetchOrderPage(opts, tracker, nextCursor);
    all.push(...page.data);
    if (!page.has_next || !page.next_cursor || page.data.length === 0) break;
    if (seenCursors.has(page.next_cursor)) {
      throw new ScalevError("Scalev API /orders mengulang cursor yang sama", 502);
    }
    seenCursors.add(page.next_cursor);
    nextCursor = page.next_cursor;
  }
  return all;
}

type ScalevStatisticsResponse = {
  results?: Array<{ count: number; day?: string }>;
};

function resolveSingleWibDay(startMs: number, endMs: number): string | null {
  const startDay = new Date(startMs + WIB_OFFSET_MS).toISOString().slice(0, 10);
  const endDay = new Date(endMs + WIB_OFFSET_MS).toISOString().slice(0, 10);
  return startDay === endDay ? startDay : null;
}

async function fetchExpectedOrderCount(
  opts: ListOrdersOptions,
  startMs: number,
  endMs: number,
  tracker: FetchTracker
): Promise<number> {
  const targetDay = resolveSingleWibDay(startMs, endMs);
  if (!targetDay || opts.product_id) {
    throw new ScalevError("Fallback Scalev hanya aman untuk satu tanggal WIB tanpa filter produk", 502);
  }

  const daysAgo = Math.max(31, Math.ceil((Date.now() - endMs) / (24 * 60 * 60 * 1000)) + 3);
  tracker.apiRequests++;
  const stats = await apiGet<ScalevStatisticsResponse>("/orders/statistics", {
    datetime_type: "confirmed_time",
    tz: "Asia/Jakarta",
    breakdown_date: "day",
    is_breakdown_status: "false",
    custom_breakdown_key: "off",
    minimum_days: daysAgo,
    status: opts.status,
    store_id: opts.store_id != null ? String(opts.store_id) : undefined,
  });
  const row = stats.results?.find((item) => item.day === targetDay);
  return Number(row?.count ?? 0);
}

async function fetchOrdersByVerifiedUnfilteredCursor(
  opts: ListOrdersOptions,
  startMs: number,
  endMs: number,
  expectedCount: number,
  tracker: FetchTracker
): Promise<ScalevOrderRaw[]> {
  if (expectedCount === 0) return [];

  // Scalev saat ini mengabaikan filter confirmed_time pada page pertama lalu 524
  // saat filter itu dikirim bersama next_cursor. Fallback memulai cursor baru tanpa
  // filter waktu, menyaring confirmed_time di client, dan berhenti HANYA setelah
  // jumlah unik cocok dengan endpoint statistics untuk tanggal yang sama.
  const unfilteredOpts: ListOrdersOptions = {
    ...opts,
    confirmed_time_since: undefined,
    confirmed_time_until: undefined,
  };
  const matched = new Map<string, ScalevOrderRaw>();
  const seenCursors = new Set<string>();
  let nextCursor: string | undefined;

  while (tracker.fallbackPages < FALLBACK_MAX_PAGES) {
    const page = await fetchOrderPage(unfilteredOpts, tracker, nextCursor, 1);
    tracker.fallbackPages++;
    for (const order of page.data) {
      if (!order.confirmed_time) continue;
      const confirmedMs = Date.parse(order.confirmed_time);
      if (confirmedMs < startMs || confirmedMs > endMs) continue;
      const key = order.id != null ? String(order.id) : order.order_id;
      matched.set(key, order);
    }

    if (matched.size === expectedCount) return [...matched.values()];
    if (matched.size > expectedCount) {
      throw new ScalevError(
        `Fallback Scalev menemukan ${matched.size} order, melebihi kontrol statistics ${expectedCount}`,
        502
      );
    }
    if (!page.has_next || !page.next_cursor || page.data.length === 0) break;
    if (seenCursors.has(page.next_cursor)) {
      throw new ScalevError("Fallback Scalev mengulang cursor yang sama", 502);
    }
    seenCursors.add(page.next_cursor);
    nextCursor = page.next_cursor;
  }

  throw new ScalevError(
    `Fallback Scalev belum lengkap: ${matched.size}/${expectedCount} order setelah ${tracker.fallbackPages} halaman`,
    502
  );
}

export async function listOrdersWithMeta(opts: ListOrdersOptions): Promise<ListOrdersResult> {
  // Jalur normal tetap cursor supaya ringan. Hanya error sementara (timeout/429/5xx)
  // yang boleh mengaktifkan fallback; auth/parameter error harus tetap terlihat.
  const tracker: FetchTracker = { apiRequests: 0, fallbackPages: 0, retries: 0 };
  try {
    const orders = dedupeScalevOrdersByExternalId(await fetchOrdersByCursor(opts, tracker));
    return { orders, strategy: "cursor", ...tracker };
  } catch (error) {
    const startMs = opts.confirmed_time_since ? Date.parse(opts.confirmed_time_since) : NaN;
    const endMs = opts.confirmed_time_until ? Date.parse(opts.confirmed_time_until) : NaN;
    if (!isTransientScalevError(error) || !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
      throw error;
    }

    console.warn(`[scalev] cursor /orders gagal (${error.status ?? "unknown"}); aktifkan fallback terverifikasi`);
    const expectedCount = await fetchExpectedOrderCount(opts, startMs, endMs, tracker);
    const orders = dedupeScalevOrdersByExternalId(
      await fetchOrdersByVerifiedUnfilteredCursor(opts, startMs, endMs, expectedCount, tracker)
    );
    return { orders, strategy: "verified_unfiltered_cursor_fallback", ...tracker };
  }
}

export async function listOrders(opts: ListOrdersOptions): Promise<ScalevOrderRaw[]> {
  return (await listOrdersWithMeta(opts)).orders;
}

// ── Fitur "Input Mengantar" ─────────────────────────────────────────────────
// Order level-detail (alamat, notes, kurir, berat) untuk disiapkan ke Mengantar.
// SENGAJA terpisah dari listOrders()/ScalevOrderRaw yang dipakai sync SALES —
// tujuan beda: sync sales cuma butuh agregat, ini butuh alamat penerima lengkap.

export type ScalevDestinationAddress = {
  name?: string | null;
  phone?: string | null;
  address?: string | null;
  province?: string | null;
  city?: string | null;
  subdistrict?: string | null; // = kecamatan
  postal_code?: string | null; // = kodepos
};

// courier_service dari Scalev = OBJEK (bukan string). `code_mengantar` = kurir
// padanan di Mengantar (mis. "JNE"), `code` = layanan (mis. "REG"). Inilah sumber
// "kurir ikut data Scalev".
export type ScalevCourierService = {
  id?: number;
  name?: string; // "REG"
  code?: string; // "REG"
  code_mengantar?: string; // "JNE"
  courier?: { id?: number; name?: string; code?: string; code_mengantar?: string } | null;
};

export type ScalevHandler = {
  id?: string | number | null;
  fullname?: string | null;
  email?: string | null;
  phone?: string | null;
};

export type ScalevInputOrderRaw = {
  id: string; // UUID Scalev
  order_id: string;
  status: string;
  // Waktu order dikonfirmasi (ISO 8601, UTC/"Z"). Dipakai sbg kunci prioritas utama
  // fulfillment saat stok rebutan (order lebih awal didahulukan).
  confirmed_time?: string | null;
  notes?: string | null;
  destination_address?: ScalevDestinationAddress | null;
  final_variants?: Record<string, number>; // variantName → qty (nama barang + jumlah)
  total_weight?: number | null;
  courier_service?: ScalevCourierService | null;
  // Gudang asal = objek. `name` cocok persis dengan PICKUP_NAME di Mengantar
  // (mis. "HAVANA STORE (KEDIRI)") → dipakai untuk resolve alamat pickup Mengantar.
  warehouse?: { id?: number; name?: string; contact_name?: string; contact_phone?: string } | null;
  payment_method?: string | null;
  gross_revenue?: number | null;
  // Customer service/handler yang ditugaskan di Scalev. Email dipakai untuk resolve ke
  // user Mengantar, lalu `_id` user Mengantar dikirim sebagai field `assignee`.
  handler?: ScalevHandler | null;
  // Dipakai buat resolve ke ScalevStore lokal (cocokkan store.id ↔ ScalevStore.scalevStoreId)
  // supaya barang belum ke-mapping bisa ditandai source="scalev" (bukan "mengantar") kalau
  // tokonya requireMapping — biar nongol di tab Scalev di halaman Pemetaan Produk.
  store?: { id: number; name: string } | null;
};

// Kolom yang diminta dari REST (list default cuma ringkasan — harus eksplisit).
const INPUT_ORDER_COLUMNS =
  "order_id,status,confirmed_time,notes,destination_address,final_variants,total_weight,courier_service,warehouse,payment_method,gross_revenue,store,handler";

/** Tarik SEMUA order status in_process (paginate cursor sampai habis). */
export async function listInProcessForInput(): Promise<ScalevInputOrderRaw[]> {
  const all: ScalevInputOrderRaw[] = [];
  let nextCursor: string | undefined;
  while (true) {
    const page = await apiGet<ScalevPage<ScalevInputOrderRaw>>("/orders", {
      page_size: 25,
      status: "in_process",
      columns: INPUT_ORDER_COLUMNS,
      next_cursor: nextCursor,
    }, 25_000);
    all.push(...page.data);
    if (!page.has_next || !page.next_cursor || page.data.length === 0) break;
    nextCursor = page.next_cursor;
  }
  return all;
}
