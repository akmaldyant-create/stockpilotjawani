import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { flushPendingScalevSalesForItem } from "@/lib/upload-helpers";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";
import { listOrdersWithMeta } from "@/lib/scalev-client";

export const maxDuration = 300;

const VALID_SALES_STATUSES = new Set([
  "confirmed",
  "ready",
  "in_process",
  "shipped",
  "shipped_rts",
  "completed",
]);

/**
 * Hitung tanggal target (WIB) dari query param atau default ke "kemarin WIB".
 */
function resolveTargetDate(dateParam: string | null): {
  wibDateStr: string;
  startUtc: Date;
  endUtc: Date;
  targetDate: Date;
} {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  let wibDateStr: string;
  if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    wibDateStr = dateParam;
  } else {
    const now = new Date();
    const wibNow = new Date(now.getTime() + WIB_OFFSET_MS);
    const wibYesterday = new Date(wibNow.getTime() - 24 * 60 * 60 * 1000);
    wibDateStr = wibYesterday.toISOString().slice(0, 10);
  }
  const [y, m, d] = wibDateStr.split("-").map(Number);
  const startUtc = new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - WIB_OFFSET_MS);
  const endUtc = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - WIB_OFFSET_MS);
  const targetDate = new Date(Date.UTC(y, m - 1, d));
  return { wibDateStr, startUtc, endUtc, targetDate };
}

type SyncStats = {
  wibDate: string;
  storesProcessed: number;
  storesSkippedOff: number;
  fetched: number;
  validStatus: number;
  processed: number;
  skippedStatus: number;
  skippedNoVariants: number;
  fetchStrategy: "cursor" | "verified_unfiltered_cursor_fallback" | "not_started";
  apiRequests: number;
  fallbackPages: number;
  apiRetries: number;
  unmapped: string[];
  matched: Record<string, string>;
  deletedRows: number;
  insertedRows: number;
  perStore: { name: string; storeId: number; orderCount: number; itemCount: number; unmapped: number }[];
};

async function doSync(dateParam: string | null): Promise<SyncStats> {
  const { wibDateStr, startUtc, endUtc, targetDate } = resolveTargetDate(dateParam);

  // 1. Get On stores. Skip toko Off entirely — gak fetch order, gak track unmapped.
  const onStores = await prisma.scalevStore.findMany({
    where: { requireMapping: true },
    select: { id: true, scalevStoreId: true, name: true },
  });

  const allStoresCount = await prisma.scalevStore.count();

  const stats: SyncStats = {
    wibDate: wibDateStr,
    storesProcessed: onStores.length,
    storesSkippedOff: allStoresCount - onStores.length,
    fetched: 0,
    validStatus: 0,
    processed: 0,
    skippedStatus: 0,
    skippedNoVariants: 0,
    fetchStrategy: "not_started",
    apiRequests: 0,
    fallbackPages: 0,
    apiRetries: 0,
    unmapped: [],
    matched: {},
    deletedRows: 0,
    insertedRows: 0,
    perStore: [],
  };

  if (onStores.length === 0) return stats;

  // 2. Load mapping lookup (sekali aja)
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

  // Aggregate sales across all On stores. Fetch + agregasi dilakukan di luar transaction
  // (transaction panjang = connection pool issue).
  // Delete + insert akan di-bungkus transaction pendek di akhir biar atomic.
  const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();

  // 4. Fetch SEMUA order user untuk window 1 hari dalam 1 paginate loop (tanpa store_id
  // filter). Sebelumnya kita fetch per-store × 6 status = 42 round-trip MCP. Sekarang
  // 1 stream, group by store.id client-side. Skip toko yang ga `requireMapping`.
  const onStoreIds = new Set(onStores.map((s) => s.scalevStoreId));

  const fetchResult = await listOrdersWithMeta({
    confirmed_time_since: startUtc.toISOString(),
    confirmed_time_until: endUtc.toISOString(),
  });
  const rawAllOrders = fetchResult.orders;
  stats.fetchStrategy = fetchResult.strategy;
  stats.apiRequests = fetchResult.apiRequests;
  stats.fallbackPages = fetchResult.fallbackPages;
  stats.apiRetries = fetchResult.retries;
  if (fetchResult.strategy === "verified_unfiltered_cursor_fallback") {
    console.warn(
      `[scalev-sync] ${wibDateStr} selesai via fallback: ${rawAllOrders.length} order, ` +
        `${fetchResult.apiRequests} request, ${fetchResult.fallbackPages} halaman, ${fetchResult.retries} retry`
    );
  }

  // Filter: window WIB benar (MCP date filter bocor) + cuma toko On.
  const inWindowOnStore = rawAllOrders.filter((o) => {
    if (!o.confirmed_time) return false;
    const ct = new Date(o.confirmed_time);
    if (ct < startUtc || ct > endUtc) return false;
    const sid = o.store?.id;
    return sid != null && onStoreIds.has(sid);
  });

  // Group by Scalev store ID
  const ordersByStore = new Map<number, typeof inWindowOnStore>();
  for (const o of inWindowOnStore) {
    const sid = o.store!.id;
    const arr = ordersByStore.get(sid) ?? [];
    arr.push(o);
    ordersByStore.set(sid, arr);
  }

  // 5. Process per-store (loop ringan, no MCP call lagi) → tulis unmapped + pending
  const perStoreResults: Array<{
    store: { id: string; scalevStoreId: number; name: string };
    orderCount: number;
    itemCount: number;
    unmappedSet: Set<string>;
    pendingRows: { itemName: string; orderDate: Date; quantity: number; source: string }[];
    localSales: Map<string, { productId: string; date: Date; qty: number }>;
    matchedForStore: Record<string, string>;
    validStatus: number;
    skippedStatus: number;
    skippedNoVariants: number;
  }> = [];

  for (const store of onStores) {
    const orders = ordersByStore.get(store.scalevStoreId) ?? [];

    const unmappedSetForStore = new Set<string>();
    const pendingRowsForStore: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];
    const matchedForStore: Record<string, string> = {};
    const localSales = new Map<string, { productId: string; date: Date; qty: number }>();
    let itemCountForStore = 0;
    let skippedStatus = 0;
    let skippedNoVariants = 0;
    let validStatus = 0;

    for (const order of orders) {
      const status = (order.status ?? "").toLowerCase().trim();
      if (!VALID_SALES_STATUSES.has(status)) {
        skippedStatus++;
        continue;
      }
      validStatus++;
      const variants = order.final_variants ?? {};
      if (Object.keys(variants).length === 0) {
        skippedNoVariants++;
        continue;
      }

      for (const [rawName, rawQty] of Object.entries(variants)) {
        const itemName = rawName.trim();
        const qty = Number(rawQty) || 0;
        if (!itemName || qty <= 0) continue;
        itemCountForStore++;

        const products = mappingLookup.get(itemName.toLowerCase().trim());
        if (!products) {
          unmappedSetForStore.add(itemName);
          pendingRowsForStore.push({
            itemName,
            orderDate: targetDate,
            quantity: qty,
            source: "scalev",
          });
          continue;
        }
        matchedForStore[itemName] = products.map((p) => p.sku).join(", ");

        for (const product of products) {
          const actualQty = qty * product.qtyPerOrder;
          const key = `${product.id}_${targetDate.toISOString()}`;
          const existing = localSales.get(key);
          if (existing) existing.qty += actualQty;
          else localSales.set(key, { productId: product.id, date: targetDate, qty: actualQty });
        }
      }
    }

    await bulkUpsertUnmappedItems(unmappedSetForStore, "scalev", store.id);
    // NOTE: pendingScalevSale insert dipindah ke atomic transaction setelah loop
    // semua store. Kalau insert per-store di sini, sync re-run akan TAMBAH pending
    // (createMany cuma append, gak delete dulu) → kena bug akumulasi qty saat
    // flush dipanggil pas mapping dibuat.

    perStoreResults.push({
      store,
      orderCount: orders.length,
      itemCount: itemCountForStore,
      unmappedSet: unmappedSetForStore,
      pendingRows: pendingRowsForStore,
      localSales,
      matchedForStore,
      validStatus,
      skippedStatus,
      skippedNoVariants,
    });
  }

  // Merge per-store results into shared stats + salesMap + allPendingRows.
  const allPendingRows: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];
  for (const r of perStoreResults) {
    stats.fetched += r.orderCount;
    stats.validStatus += r.validStatus;
    stats.skippedStatus += r.skippedStatus;
    stats.skippedNoVariants += r.skippedNoVariants;
    Object.assign(stats.matched, r.matchedForStore);
    for (const name of r.unmappedSet) {
      if (!stats.unmapped.includes(name)) stats.unmapped.push(name);
    }
    for (const [key, val] of r.localSales) {
      const ex = salesMap.get(key);
      if (ex) ex.qty += val.qty;
      else salesMap.set(key, val);
    }
    allPendingRows.push(...r.pendingRows);
    stats.perStore.push({
      name: r.store.name,
      storeId: r.store.scalevStoreId,
      orderCount: r.orderCount,
      itemCount: r.itemCount,
      unmapped: r.unmappedSet.size,
    });
  }

  // 5a. Atomic replace PendingScalevSale untuk (source=scalev, orderDate=targetDate).
  // Bug history: dulu createMany dipanggil per-store TANPA delete dulu. Kalau sync
  // re-run untuk tgl yg sama dgn item yg belum ada mapping, pending rows menumpuk.
  // Saat mapping akhirnya dibuat, flush summasi semua pending → DailySales qty melebihi
  // angka sebenarnya. Sekarang atomic replace persis kayak DailySales.
  await prisma.$transaction(
    async (tx) => {
      await tx.pendingScalevSale.deleteMany({
        where: { source: "scalev", orderDate: targetDate },
      });
      if (allPendingRows.length > 0) {
        await tx.pendingScalevSale.createMany({ data: allPendingRows });
      }
    },
    { timeout: 15_000 }
  );

  // 5b. Atomic replace DailySales channel=scalev untuk targetDate.
  // Bug history: dulu deleteMany jalan di awal (sebelum fetch 4 menit), createMany di akhir.
  // Kalau 2 sync race / flush concurrent insert duluan → createMany kena unique constraint
  // → ROLLBACK insert TAPI delete sudah commit duluan → data hilang. Sekarang atomic.
  const createRows = [...salesMap.values()].map((s) => ({
    productId: s.productId,
    date: s.date,
    channel: "scalev",
    quantity: s.qty,
  }));
  await prisma.$transaction(
    async (tx) => {
      const del = await tx.dailySales.deleteMany({
        where: { channel: "scalev", date: targetDate },
      });
      stats.deletedRows = del.count;
      if (createRows.length > 0) {
        await tx.dailySales.createMany({ data: createRows });
      }
    },
    { timeout: 30_000 }
  );
  stats.insertedRows = createRows.length;
  stats.processed = createRows.length;

  // 6. Auto-flush parking lot
  for (const itemName of Object.keys(stats.matched)) {
    await flushPendingScalevSalesForItem(itemName);
  }

  return stats;
}

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const auth = req.headers.get("authorization");
  return auth === `Bearer ${secret}`;
}

/**
 * GET /api/scalev/sync — Vercel cron (daily, target = kemarin WIB)
 * Auth: Bearer CRON_SECRET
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
 * POST /api/scalev/sync — Manual trigger dari UI
 * Body: { date?: "YYYY-MM-DD" }
 */
export async function POST(request: NextRequest) {
  try {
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
