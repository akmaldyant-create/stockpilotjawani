// Client untuk Scalev MCP HTTP endpoint (streamable HTTP transport).
// Flow: initialize → grab mcp-session-id → tools/call dengan session header.
// Session di-cache module-level; auto re-init kalo server reject sesi.

const MCP_URL = process.env.SCALEV_MCP_URL?.replace(/\\n$/, "").trim() ?? "https://mcp.scalev.id/mcp";
const TOKEN = process.env.SCALEV_API_KEY?.replace(/\\n$/, "").trim();

export type ScalevStoreRaw = {
  id: number;
  business_id: number;
  name: string;
  logo?: string | null;
  custom_domain?: { id: number; full_url: string; is_verified: boolean } | null;
};

export type ScalevVariantRaw = {
  id: number;
  name: string;
  display?: string | null;
  fullname?: string | null;
};

export type ScalevProductRaw = {
  id: number;
  name: string;
  display: string;
  item_type: "physical" | "digital" | "course";
  item_type_name?: string;
  variant_count?: number;
  variants?: ScalevVariantRaw[];
};

type ScalevPage<T> = {
  has_next: boolean;
  last_id: number | null;
  page_size: number;
  results: T[];
};

type McpEnvelope<T> = { code: number; data: T };

class ScalevError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = "ScalevError";
  }
}

let cachedSessionId: string | null = null;

function authHeaders(): HeadersInit {
  if (!TOKEN) throw new ScalevError("SCALEV_API_KEY belum di-set di env");
  return {
    Authorization: `Bearer ${TOKEN}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
}

async function initializeSession(): Promise<string> {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "stockpilot", version: "1.0" },
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ScalevError(`MCP initialize HTTP ${res.status}: ${body.slice(0, 200)}`, res.status);
  }
  const sessionId = res.headers.get("mcp-session-id");
  if (!sessionId) throw new ScalevError("MCP initialize tidak return mcp-session-id");

  // Acknowledge initialized (some MCP servers require this notification before tool calls)
  await fetch(MCP_URL, {
    method: "POST",
    headers: { ...authHeaders(), "Mcp-Session-Id": sessionId },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  }).catch(() => undefined);

  return sessionId;
}

async function getSession(): Promise<string> {
  if (cachedSessionId) return cachedSessionId;
  cachedSessionId = await initializeSession();
  return cachedSessionId;
}

function parseMaybeSse(text: string): { result?: { content: { text: string }[] }; error?: { message?: string } } {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);

  const dataLines = trimmed
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim());

  if (dataLines.length === 0) throw new ScalevError("Empty MCP response");
  return JSON.parse(dataLines[dataLines.length - 1]);
}

async function callMcp<T>(toolName: string, args: Record<string, unknown>, retry = true): Promise<T> {
  const sessionId = await getSession();

  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: { ...authHeaders(), "Mcp-Session-Id": sessionId },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });

  if (res.status === 400 || res.status === 404) {
    // Likely stale session; invalidate + retry once
    cachedSessionId = null;
    if (retry) return callMcp<T>(toolName, args, false);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ScalevError(`Scalev MCP ${toolName} HTTP ${res.status}: ${body.slice(0, 200)}`, res.status);
  }

  const text = await res.text();
  const json = parseMaybeSse(text);

  if (json.error) {
    const msg = json.error.message ?? JSON.stringify(json.error);
    // Auth error → token issue, surface clearly
    if (/401|Invalid API key|Unauthorized/i.test(msg)) {
      throw new ScalevError(`Scalev API key invalid — cek SCALEV_API_KEY di env. (${msg})`);
    }
    throw new ScalevError(`Scalev MCP ${toolName}: ${msg}`);
  }

  const content = json.result?.content?.[0];
  if (!content || typeof content.text !== "string") {
    throw new ScalevError(`Scalev MCP ${toolName} empty content`);
  }
  return JSON.parse(content.text) as T;
}

export async function listStores(
  opts: { search?: string; page_size?: number; last_id?: number } = {}
): Promise<ScalevStoreRaw[]> {
  const all: ScalevStoreRaw[] = [];
  let lastId: number | undefined = opts.last_id;

  while (true) {
    const args: Record<string, unknown> = { page_size: opts.page_size ?? 25 };
    if (opts.search) args.search = opts.search;
    if (lastId != null) args.last_id = lastId;

    const env = await callMcp<McpEnvelope<ScalevPage<ScalevStoreRaw>>>(
      "list_simplified_stores",
      args
    );
    const page = env.data;
    all.push(...page.results);
    if (!page.has_next || page.last_id == null || page.results.length === 0) break;
    lastId = page.last_id;
  }
  return all;
}

export type ScalevOrderRaw = {
  id: number; // Scalev internal order ID — pakai sebagai dedup key
  order_id: string; // human readable
  status: string;
  confirmed_time: string | null;
  platform?: string;
  final_variants?: Record<string, number>; // variantName → qty
  store?: { id: number; name: string };
};

export async function listOrders(
  opts: {
    store_id: number;
    confirmed_time_since?: string; // ISO 8601
    confirmed_time_until?: string;
    status?: string;
  }
): Promise<ScalevOrderRaw[]> {
  // Status sales valid (mirror CSV upload route)
  const VALID_STATUSES = ["confirmed", "in_process", "ready", "shipped", "shipped_rts", "completed"];
  const statuses = opts.status ? [opts.status] : VALID_STATUSES;

  const all: ScalevOrderRaw[] = [];
  for (const status of statuses) {
    let lastId: number | undefined;
    while (true) {
      const args: Record<string, unknown> = {
        store_id: String(opts.store_id),
        page_size: 25,
        status,
        columns: "order_id,final_variants,store,status,confirmed_time,platform",
      };
      if (opts.confirmed_time_since) args.confirmed_time_since = opts.confirmed_time_since;
      if (opts.confirmed_time_until) args.confirmed_time_until = opts.confirmed_time_until;
      if (lastId != null) args.last_id = lastId;

      const env = await callMcp<McpEnvelope<ScalevPage<ScalevOrderRaw>>>("list_order", args);
      const page = env.data;
      all.push(...page.results);
      if (!page.has_next || page.last_id == null || page.results.length === 0) break;
      lastId = page.last_id;
    }
  }
  return all;
}

export async function listStoresProducts(
  storeId: number,
  opts: { item_type?: "physical" | "digital" | "course" } = {}
): Promise<ScalevProductRaw[]> {
  const all: ScalevProductRaw[] = [];
  let lastId: number | undefined;

  while (true) {
    const args: Record<string, unknown> = { store_id: storeId, page_size: 25 };
    if (opts.item_type) args.item_type = opts.item_type;
    if (lastId != null) args.last_id = lastId;

    const env = await callMcp<McpEnvelope<ScalevPage<ScalevProductRaw>>>(
      "list_stores_products",
      args
    );
    const page = env.data;
    all.push(...page.results);
    if (!page.has_next || page.last_id == null || page.results.length === 0) break;
    lastId = page.last_id;
  }
  return all;
}
