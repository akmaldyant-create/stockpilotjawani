// Client untuk Scalev REST API v3 (api.scalev.com/v3).
// Auth: static Bearer SCALEV_API_KEY. Stateless — tidak ada session.
//
// History: dulu kita pakai MCP transport via mcp.scalev.id/mcp. Scalev rebrand
// .id → .com dan endpoint MCP lama dimatikan tanpa redirect (cert expired → 526).
// Endpoint MCP baru (mcp.scalev.com/mcp) pakai OAuth Dynamic Client Registration
// yang butuh browser flow — tidak cocok untuk cron Vercel server-to-server.
// Solusi: skip MCP, call REST v3 langsung. Token sama, transport beda.

const API_URL = process.env.SCALEV_API_URL?.replace(/\\n$/, "").trim() ?? "https://api.scalev.com/v3";
const TOKEN = process.env.SCALEV_API_KEY?.replace(/\\n$/, "").trim();

export type ScalevStoreRaw = {
  id: number;
  business_id: number;
  name: string;
  logo?: string | null;
  custom_domain?: { id: number; full_url: string; is_verified: boolean } | null;
};

export type ScalevOrderRaw = {
  id: number; // Scalev internal order ID — pakai sebagai dedup key
  order_id: string; // human readable
  status: string;
  confirmed_time: string | null;
  platform?: string;
  final_variants?: Record<string, number>; // variantName → qty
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

function authHeaders(): HeadersInit {
  if (!TOKEN) throw new ScalevError("SCALEV_API_KEY belum di-set di env");
  return {
    Authorization: `Bearer ${TOKEN}`,
    Accept: "application/json",
  };
}

async function apiGet<T>(path: string, query: Record<string, string | number | undefined>): Promise<T> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v == null) continue;
    params.set(k, String(v));
  }
  const url = `${API_URL}${path}${params.size > 0 ? `?${params.toString()}` : ""}`;
  const res = await fetch(url, { method: "GET", headers: authHeaders() });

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
  return (await res.json()) as T;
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

export async function listOrders(
  opts: {
    store_id?: number; // optional — kalau dikosongin, return semua store user
    confirmed_time_since?: string; // ISO 8601
    confirmed_time_until?: string;
    status?: string;
    product_id?: string;
  }
): Promise<ScalevOrderRaw[]> {
  // Status filter dihilangkan di default: REST return all statuses dalam 1 paginate
  // loop — client-side filter VALID_SALES_STATUSES tetap jalan di sync route.
  // page_size max 25 per spec.
  const all: ScalevOrderRaw[] = [];
  let nextCursor: string | undefined;
  while (true) {
    const page = await apiGet<ScalevPage<ScalevOrderRaw>>("/orders", {
      page_size: 25,
      columns: "order_id,final_variants,store,status,confirmed_time,platform",
      store_id: opts.store_id != null ? String(opts.store_id) : undefined,
      status: opts.status,
      product_id: opts.product_id,
      confirmed_time_since: opts.confirmed_time_since,
      confirmed_time_until: opts.confirmed_time_until,
      next_cursor: nextCursor,
    });
    all.push(...page.data);
    if (!page.has_next || !page.next_cursor || page.data.length === 0) break;
    nextCursor = page.next_cursor;
  }
  return all;
}
