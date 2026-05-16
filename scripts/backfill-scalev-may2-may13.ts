// Backfill DailySales channel='scalev' untuk 2-13 Mei 2026 pakai approach baru:
// 1 fetch besar tanpa store_id filter, group client-side per tanggal & store.
// Idempotent per tanggal: delete + insert DailySales + PendingScalevSale.
// Shopee data UN-touched.

import { prisma } from "../src/lib/prisma";
import { bulkUpsertUnmappedItems } from "../src/lib/bulk-unmapped";

const MCP_URL = process.env.SCALEV_MCP_URL?.replace(/\\n$/, "").trim() ?? "https://mcp.scalev.id/mcp";
const TOKEN = process.env.SCALEV_API_KEY?.replace(/\\n$/, "").trim();

type ScalevOrder = {
  id: number;
  order_id: string;
  status: string;
  confirmed_time: string | null;
  store?: { id: number; name: string };
  final_variants?: Record<string, number>;
};
type Page = { has_next: boolean; last_id: number | null; results: ScalevOrder[] };

const VALID_SALES_STATUSES = new Set([
  "confirmed", "ready", "in_process", "shipped", "shipped_rts", "completed",
]);

let cachedSession: string | null = null;

async function initSession(): Promise<string> {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "stockpilot-backfill", version: "1.0" } },
    }),
  });
  const sid = res.headers.get("mcp-session-id");
  if (!sid) throw new Error(`init failed: HTTP ${res.status}`);
  await fetch(MCP_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Session-Id": sid },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });
  return sid;
}

async function getSession() {
  if (!cachedSession) cachedSession = await initSession();
  return cachedSession;
}

function parseSse(text: string) {
  const t = text.trim();
  if (t.startsWith("{")) return JSON.parse(t);
  const dataLines = t.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
  return JSON.parse(dataLines[dataLines.length - 1]);
}

async function fetchPageOnce(lastId: number | undefined, since: string): Promise<Page> {
  const sid = await getSession();
  const args: Record<string, unknown> = {
    page_size: 25,
    columns: "order_id,final_variants,store,status,confirmed_time",
    confirmed_time_since: since,
  };
  if (lastId != null) args.last_id = lastId;

  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Session-Id": sid },
    body: JSON.stringify({
      jsonrpc: "2.0", id: Date.now(), method: "tools/call",
      params: { name: "list_order", arguments: args },
    }),
  });
  if (res.status === 400 || res.status === 404) {
    cachedSession = null;
    throw new Error(`session stale HTTP ${res.status}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const json = parseSse(text);
  if (json.error) throw new Error(`MCP error: ${json.error.message ?? JSON.stringify(json.error)}`);
  return JSON.parse(json.result.content[0].text).data;
}

async function fetchPage(lastId: number | undefined, since: string): Promise<Page> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fetchPageOnce(lastId, since);
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`    [retry ${attempt + 1}] page fetch error: ${msg}`);
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function main() {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  const FROM = "2026-05-02";
  const TO = "2026-05-13";

  const [fy, fm, fd] = FROM.split("-").map(Number);
  const fromStartUtc = new Date(Date.UTC(fy, fm - 1, fd, 0, 0, 0) - WIB_OFFSET_MS);
  console.log(`Backfill window: ${FROM} → ${TO} WIB`);
  console.log(`Fetch since (UTC): ${fromStartUtc.toISOString()}\n`);

  // Load mappings + on stores
  const onStores = await prisma.scalevStore.findMany({
    where: { requireMapping: true },
    select: { id: true, scalevStoreId: true, name: true },
  });
  const onStoreIds = new Set(onStores.map((s) => s.scalevStoreId));
  const savedMappings = await prisma.scalevMapping.findMany({
    include: { product: { select: { id: true, sku: true } } },
  });
  const mappingLookup = new Map<string, { id: string; sku: string; qtyPerOrder: number }[]>();
  for (const m of savedMappings) {
    const key = m.itemName.toLowerCase().trim();
    const entry = { id: m.product.id, sku: m.product.sku, qtyPerOrder: m.qtyPerOrder };
    const ex = mappingLookup.get(key);
    if (ex) ex.push(entry);
    else mappingLookup.set(key, [entry]);
  }
  console.log(`Mapping entries: ${mappingLookup.size}, On stores: ${onStores.length}\n`);

  // ===== Phase 1: fetch all orders =====
  console.log("Fetching all orders (descending, early-exit when confirmed_time < fromStart)...");
  const since = fromStartUtc.toISOString();
  const all: ScalevOrder[] = [];
  let lastId: number | undefined;
  let pages = 0;
  const t0 = Date.now();

  while (true) {
    const page = await fetchPage(lastId, since);
    pages++;
    if (page.results.length === 0) break;
    all.push(...page.results);

    const lastOrder = page.results[page.results.length - 1];
    if (lastOrder.confirmed_time && new Date(lastOrder.confirmed_time) < fromStartUtc) {
      console.log(`  Early-exit at page ${pages}, last confirmed=${lastOrder.confirmed_time}`);
      break;
    }
    if (!page.has_next || page.last_id == null) break;
    lastId = page.last_id;

    if (pages % 10 === 0) {
      console.log(`  ...page ${pages}, last confirmed=${lastOrder.confirmed_time}, total fetched=${all.length}`);
    }
  }

  console.log(`\nFetched ${all.length} orders in ${pages} pages, ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // ===== Phase 2: per-date processing =====
  const dates: string[] = [];
  for (let d = 2; d <= 13; d++) dates.push(`2026-05-${String(d).padStart(2, "0")}`);

  for (const dateStr of dates) {
    const [yy, mm, dd] = dateStr.split("-").map(Number);
    const dayStart = new Date(Date.UTC(yy, mm - 1, dd, 0, 0, 0) - WIB_OFFSET_MS);
    const dayEnd = new Date(Date.UTC(yy, mm - 1, dd, 23, 59, 59, 999) - WIB_OFFSET_MS);
    const targetDate = new Date(Date.UTC(yy, mm - 1, dd));

    const dayOrders = all.filter((o) => {
      if (!o.confirmed_time) return false;
      const ct = new Date(o.confirmed_time);
      if (ct < dayStart || ct > dayEnd) return false;
      const sid = o.store?.id;
      return sid != null && onStoreIds.has(sid);
    });

    // Group by store
    const ordersByStore = new Map<number, ScalevOrder[]>();
    for (const o of dayOrders) {
      const sid = o.store!.id;
      const arr = ordersByStore.get(sid) ?? [];
      arr.push(o);
      ordersByStore.set(sid, arr);
    }

    const salesMap = new Map<string, { productId: string; qty: number }>();
    let totalMapped = 0, totalUnmapped = 0;

    // Per-store: tulis UnmappedItem + collect pending rows
    const allPendingRows: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];
    for (const store of onStores) {
      const orders = ordersByStore.get(store.scalevStoreId) ?? [];
      const unmappedSet = new Set<string>();
      const pendingRows: typeof allPendingRows = [];

      for (const order of orders) {
        const status = (order.status ?? "").toLowerCase().trim();
        if (!VALID_SALES_STATUSES.has(status)) continue;
        const variants = order.final_variants ?? {};
        for (const [rawName, rawQty] of Object.entries(variants)) {
          const itemName = rawName.trim();
          const qty = Number(rawQty) || 0;
          if (!itemName || qty <= 0) continue;
          const products = mappingLookup.get(itemName.toLowerCase().trim());
          if (!products) {
            totalUnmapped++;
            unmappedSet.add(itemName);
            pendingRows.push({ itemName, orderDate: targetDate, quantity: qty, source: "scalev" });
            continue;
          }
          totalMapped++;
          for (const p of products) {
            const actualQty = qty * p.qtyPerOrder;
            const key = p.id;
            const ex = salesMap.get(key);
            if (ex) ex.qty += actualQty;
            else salesMap.set(key, { productId: p.id, qty: actualQty });
          }
        }
      }

      if (unmappedSet.size > 0) {
        await bulkUpsertUnmappedItems(unmappedSet, "scalev", store.id);
      }
      allPendingRows.push(...pendingRows);
    }

    // Transaction: replace DailySales + PendingScalevSale for this date
    const createRows = [...salesMap.values()].map((s) => ({
      productId: s.productId,
      date: targetDate,
      channel: "scalev",
      quantity: s.qty,
    }));

    let deletedSales = 0, deletedPending = 0;
    await prisma.$transaction(async (tx) => {
      const delS = await tx.dailySales.deleteMany({ where: { channel: "scalev", date: targetDate } });
      deletedSales = delS.count;
      const delP = await tx.pendingScalevSale.deleteMany({ where: { orderDate: targetDate, source: "scalev" } });
      deletedPending = delP.count;
      if (createRows.length > 0) {
        await tx.dailySales.createMany({ data: createRows });
      }
      if (allPendingRows.length > 0) {
        await tx.pendingScalevSale.createMany({ data: allPendingRows });
      }
    }, { timeout: 60_000 });

    console.log(
      `${dateStr}  orders=${String(dayOrders.length).padStart(3)}  mapped=${String(totalMapped).padStart(4)}  unmapped=${String(totalUnmapped).padStart(3)}  ` +
      `dailySales: del=${String(deletedSales).padStart(3)} ins=${String(createRows.length).padStart(3)}  ` +
      `pending: del=${String(deletedPending).padStart(3)} ins=${String(allPendingRows.length).padStart(3)}`
    );
  }

  console.log("\nBackfill done.");
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
