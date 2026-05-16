// Usage: npx tsx scripts/count-orders-by-date.ts YYYY-MM-DD
// Fetch semua order Scalev untuk 1 tanggal WIB, breakdown per store + status.
// Buat cocok manual sama Scalev dashboard.

import { prisma } from "../src/lib/prisma";

const MCP_URL = process.env.SCALEV_MCP_URL?.replace(/\\n$/, "").trim() ?? "https://mcp.scalev.id/mcp";
const TOKEN = process.env.SCALEV_API_KEY?.replace(/\\n$/, "").trim();

type ScalevOrder = {
  id: number;
  order_id: string;
  status: string;
  confirmed_time: string | null;
  store?: { id: number; name: string };
};
type Page = { has_next: boolean; last_id: number | null; results: ScalevOrder[] };

let cachedSession: string | null = null;
async function getSession() {
  if (cachedSession) return cachedSession;
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "stockpilot", version: "1.0" } },
    }),
  });
  const sid = res.headers.get("mcp-session-id");
  if (!sid) throw new Error("no mcp-session-id");
  await fetch(MCP_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Session-Id": sid },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });
  cachedSession = sid;
  return sid;
}

function parseSse(text: string) {
  const t = text.trim();
  if (t.startsWith("{")) return JSON.parse(t);
  const dataLines = t.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
  return JSON.parse(dataLines[dataLines.length - 1]);
}

async function fetchPage(lastId: number | undefined, since: string): Promise<Page> {
  const sid = await getSession();
  const args: Record<string, unknown> = {
    page_size: 25,
    columns: "order_id,status,confirmed_time,store",
    confirmed_time_since: since,
  };
  if (lastId != null) args.last_id = lastId;

  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Session-Id": sid },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name: "list_order", arguments: args },
    }),
  });
  const text = await res.text();
  const json = parseSse(text);
  const content = json.result?.content?.[0];
  return JSON.parse(content.text).data;
}

async function main() {
  const dateArg = process.argv[2];
  if (!dateArg || !/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) {
    console.error("Usage: count-orders-by-date.ts YYYY-MM-DD");
    process.exit(1);
  }
  const [y, m, d] = dateArg.split("-").map(Number);
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  const startUtc = new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - WIB_OFFSET_MS);
  const endUtc = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - WIB_OFFSET_MS);

  console.log(`Window WIB ${dateArg}: ${startUtc.toISOString()} → ${endUtc.toISOString()}\n`);

  const stores = await prisma.scalevStore.findMany({
    select: { scalevStoreId: true, name: true, requireMapping: true },
  });
  const storeName = new Map(stores.map((s) => [s.scalevStoreId, s.name]));
  const isOn = new Map(stores.map((s) => [s.scalevStoreId, s.requireMapping]));

  // MCP `confirmed_time_until` di-ignore. Server sort desc by created_at, return latest dulu.
  // Strategi: pass `confirmed_time_since = startUtc`, paginate sampai page terakhir berisi
  // order dengan confirmed_time < startUtc (artinya udah lewat window).
  const since = startUtc.toISOString();
  const inWindow: ScalevOrder[] = [];
  let lastId: number | undefined;
  let pages = 0;
  const t0 = Date.now();

  while (true) {
    const page = await fetchPage(lastId, since);
    pages++;
    if (page.results.length === 0) break;

    // Collect orders yang masuk window
    for (const o of page.results) {
      if (!o.confirmed_time) continue;
      const ct = new Date(o.confirmed_time);
      if (ct >= startUtc && ct <= endUtc) inWindow.push(o);
    }

    // Early-exit: kalau semua order di page terakhir SUDAH < startUtc, ga ada gunanya lanjut
    const lastOrder = page.results[page.results.length - 1];
    if (lastOrder.confirmed_time && new Date(lastOrder.confirmed_time) < startUtc) {
      console.log(`Early exit di page ${pages} — order terakhir confirmed=${lastOrder.confirmed_time} < window start`);
      break;
    }

    if (!page.has_next || page.last_id == null) break;
    lastId = page.last_id;

    if (pages % 5 === 0) {
      console.log(`  ...page ${pages}, last confirmed=${lastOrder.confirmed_time}, total in-window so far=${inWindow.length}`);
    }
  }

  console.log(`\nFetched ${pages} pages in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`In WIB window: ${inWindow.length}\n`);

  // Group: store → status
  const byStore = new Map<number, Map<string, number>>();
  for (const o of inWindow) {
    const sid = o.store?.id ?? -1;
    const st = (o.status ?? "(none)").toLowerCase();
    const s = byStore.get(sid) ?? new Map();
    s.set(st, (s.get(st) ?? 0) + 1);
    byStore.set(sid, s);
  }

  const allStatuses = new Set<string>();
  for (const s of byStore.values()) for (const k of s.keys()) allStatuses.add(k);
  const sortedStatuses = [...allStatuses].sort();

  const VALID = new Set(["confirmed", "in_process", "ready", "shipped", "shipped_rts", "completed"]);

  console.log("Store".padEnd(30) + "On  " + sortedStatuses.map((s) => s.padStart(11)).join("") + "  TOTAL  VALID");
  console.log("-".repeat(140));
  let grandTotal = 0, grandValid = 0;
  const sorted = [...byStore.entries()].sort((a, b) => {
    const totalA = [...a[1].values()].reduce((s, v) => s + v, 0);
    const totalB = [...b[1].values()].reduce((s, v) => s + v, 0);
    return totalB - totalA;
  });
  for (const [sid, statusMap] of sorted) {
    const name = storeName.get(sid) ?? `(unknown #${sid})`;
    const on = isOn.get(sid) === true ? "On " : isOn.get(sid) === false ? "Off" : "  ?";
    let total = 0, valid = 0;
    const cells = sortedStatuses.map((st) => {
      const c = statusMap.get(st) ?? 0;
      total += c;
      if (VALID.has(st)) valid += c;
      return c === 0 ? "          -" : String(c).padStart(11);
    });
    grandTotal += total;
    grandValid += valid;
    console.log(name.slice(0, 28).padEnd(30) + on + " " + cells.join("") + "  " + String(total).padStart(5) + "  " + String(valid).padStart(5));
  }
  console.log("-".repeat(140));
  console.log("TOTAL".padEnd(34) + " ".repeat(sortedStatuses.length * 11) + "  " + String(grandTotal).padStart(5) + "  " + String(grandValid).padStart(5));

  console.log(`\nValid status = ${[...VALID].join(", ")}`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
