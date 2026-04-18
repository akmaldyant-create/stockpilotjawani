import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { flushPendingScalevSalesForItem } from "@/lib/upload-helpers";

export const maxDuration = 60;

const VALID_SALES_STATUSES = new Set([
  "confirmed", "ready", "in_process", "shipped", "completed",
]);

interface ScalevOrder {
  order_id: string;
  status: string;
  confirmed_time: string | null;
  final_variants: Record<string, number> | null;
}

interface ScalevResponse {
  code: number;
  status: string;
  data: {
    page_size: number;
    last_id: number | null;
    has_next: boolean;
    results: ScalevOrder[];
  };
}

/**
 * Hitung tanggal target (WIB) dari query param atau default ke "kemarin WIB".
 * Return Date object di-normalize ke 00:00 WIB (yang di JS = previous day 17:00 UTC).
 */
function resolveTargetDate(dateParam: string | null): { wibDateStr: string; startUtc: Date; endUtc: Date } {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  let wibDateStr: string;
  if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    wibDateStr = dateParam;
  } else {
    // Kemarin WIB = (now + 7h) - 1 day, ambil tanggal
    const now = new Date();
    const wibNow = new Date(now.getTime() + WIB_OFFSET_MS);
    const wibYesterday = new Date(wibNow.getTime() - 24 * 60 * 60 * 1000);
    wibDateStr = wibYesterday.toISOString().slice(0, 10);
  }
  // Range UTC untuk `wibDateStr` 00:00–23:59:59 WIB
  const [y, m, d] = wibDateStr.split("-").map(Number);
  // Target hari di WIB: 00:00 WIB = (y-m-d) 00:00 +07:00 = (y-m-d) -07:00 UTC
  const startUtc = new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - WIB_OFFSET_MS);
  const endUtc = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - WIB_OFFSET_MS);
  return { wibDateStr, startUtc, endUtc };
}

async function fetchScalevOrders(baseUrl: string, token: string, startUtc: Date, endUtc: Date): Promise<ScalevOrder[]> {
  const all: ScalevOrder[] = [];
  let lastId: number | undefined;
  const MAX_PAGES = 200;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(`${baseUrl}/order`);
    url.searchParams.set("page_size", "25");
    url.searchParams.set("confirmed_time_since", startUtc.toISOString());
    url.searchParams.set("confirmed_time_until", endUtc.toISOString());
    url.searchParams.set("columns", "order_id,status,confirmed_time,final_variants");
    if (lastId !== undefined) url.searchParams.set("last_id", String(lastId));
    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Scalev API ${res.status}: ${await res.text().catch(() => "")}`);
    }
    const json = await res.json() as ScalevResponse;
    const results = json.data?.results ?? [];
    if (results.length === 0) break;
    all.push(...results);
    if (!json.data.has_next || json.data.last_id == null) break;
    lastId = json.data.last_id;
  }
  return all;
}

async function doSync(dateParam: string | null) {
  const apiKey = process.env.SCALEV_API_KEY;
  const baseUrl = process.env.SCALEV_BASE_URL;
  if (!apiKey || !baseUrl) {
    throw new Error("SCALEV_API_KEY / SCALEV_BASE_URL belum di-set di env");
  }

  const { wibDateStr, startUtc, endUtc } = resolveTargetDate(dateParam);
  const targetDate = new Date(Date.UTC(
    parseInt(wibDateStr.slice(0, 4)),
    parseInt(wibDateStr.slice(5, 7)) - 1,
    parseInt(wibDateStr.slice(8, 10)),
  ));

  // 1. Fetch orders
  const orders = await fetchScalevOrders(baseUrl, apiKey, startUtc, endUtc);

  // 2. Load mapping
  const savedMappings = await prisma.scalevMapping.findMany({
    include: { product: { select: { id: true, sku: true } } },
  });
  const mappingLookup = new Map<string, { id: string; sku: string; qtyPerOrder: number }[]>();
  for (const m of savedMappings) {
    const key = m.itemName.toLowerCase().trim();
    const entry = { id: m.product.id, sku: m.product.sku, qtyPerOrder: m.qtyPerOrder };
    const existing = mappingLookup.get(key);
    if (existing) existing.push(entry);
    else mappingLookup.set(key, [entry]);
  }

  const stats = {
    wibDate: wibDateStr,
    fetched: orders.length,
    validStatus: 0,
    processed: 0,
    skippedStatus: 0,
    skippedNoVariants: 0,
    unmapped: [] as string[],
    matched: {} as Record<string, string>,
    deletedRows: 0,
    insertedRows: 0,
  };
  const unmappedSet = new Set<string>();
  const pendingParkingRows: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];

  // 3. Aggregate salesMap
  const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();

  for (const order of orders) {
    const status = (order.status ?? "").toLowerCase().trim();
    if (!VALID_SALES_STATUSES.has(status)) { stats.skippedStatus++; continue; }
    stats.validStatus++;
    const variants = order.final_variants ?? {};
    if (Object.keys(variants).length === 0) { stats.skippedNoVariants++; continue; }

    for (const [rawName, rawQty] of Object.entries(variants)) {
      const itemName = rawName.trim();
      const qty = Number(rawQty) || 0;
      if (!itemName || qty <= 0) continue;

      const products = mappingLookup.get(itemName.toLowerCase().trim());
      if (!products) {
        if (!unmappedSet.has(itemName)) {
          unmappedSet.add(itemName);
          stats.unmapped.push(itemName);
        }
        pendingParkingRows.push({
          itemName, orderDate: targetDate, quantity: qty, source: "scalev",
        });
        continue;
      }
      stats.matched[itemName] = products.map((p) => p.sku).join(", ");

      for (const product of products) {
        const actualQty = qty * product.qtyPerOrder;
        const key = `${product.id}_${targetDate.toISOString()}`;
        const existing = salesMap.get(key);
        if (existing) existing.qty += actualQty;
        else salesMap.set(key, { productId: product.id, date: targetDate, qty: actualQty });
      }
    }
  }

  // 4. Save unmapped items
  for (const name of unmappedSet) {
    await prisma.unmappedItem.upsert({
      where: { itemName_source: { itemName: name, source: "scalev" } },
      create: { itemName: name, source: "scalev", orderCount: 1 },
      update: { orderCount: { increment: 1 }, lastSeen: new Date() },
    });
  }
  if (pendingParkingRows.length > 0) {
    await prisma.pendingScalevSale.createMany({ data: pendingParkingRows });
  }

  // 5. Idempotent replace: delete existing channel=scalev + date, insert new
  const del = await prisma.dailySales.deleteMany({
    where: { channel: "scalev", date: targetDate },
  });
  stats.deletedRows = del.count;

  const createRows = [...salesMap.values()].map((s) => ({
    productId: s.productId, date: s.date, channel: "scalev", quantity: s.qty,
  }));
  if (createRows.length > 0) {
    await prisma.dailySales.createMany({ data: createRows });
  }
  stats.insertedRows = createRows.length;
  stats.processed = createRows.length;

  // 6. Auto-flush parking lot for items that now have mappings
  for (const itemName of Object.keys(stats.matched)) {
    await flushPendingScalevSalesForItem(itemName);
  }

  return stats;
}

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true; // dev mode tanpa secret
  const auth = req.headers.get("authorization");
  if (auth === `Bearer ${secret}`) return true;
  // Also allow if request comes from authenticated user (manual trigger via UI)
  // For simplicity we only check bearer here. UI trigger should POST + use its own auth.
  return false;
}

/**
 * GET /api/scalev/sync — Vercel cron trigger (daily 01:00 UTC = 08:00 WIB)
 * Auth: Bearer CRON_SECRET (Vercel sends this automatically)
 * Optional: ?date=YYYY-MM-DD untuk manual override
 */
export async function GET(request: NextRequest) {
  try {
    if (!isAuthorized(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get("date");
    const stats = await doSync(dateParam);
    return NextResponse.json({ success: true, ...stats });
  } catch (error) {
    console.error("Scalev sync error:", error);
    return NextResponse.json(
      { error: "Sync gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

/**
 * POST /api/scalev/sync — Manual trigger dari UI (authenticated user)
 * Body: { date?: "YYYY-MM-DD" }
 */
export async function POST(request: NextRequest) {
  try {
    // Manual POST assumed to be from authenticated user via UI
    const body = await request.json().catch(() => ({}));
    const dateParam = typeof body.date === "string" ? body.date : null;
    const stats = await doSync(dateParam);
    return NextResponse.json({ success: true, ...stats });
  } catch (error) {
    console.error("Scalev sync error:", error);
    return NextResponse.json(
      { error: "Sync gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}
