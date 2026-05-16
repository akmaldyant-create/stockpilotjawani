import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { flushPendingScalevSalesForItem } from "@/lib/upload-helpers";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";
import { listOrders } from "@/lib/scalev-client";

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
  // (Scalev fetch bisa 4 menit; transaction panjang = connection pool issue).
  // Delete + insert akan di-bungkus transaction pendek di akhir biar atomic.
  const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();

  // 4. Loop per On store: fetch + process
  for (const store of onStores) {
    const rawOrders = await listOrders({
      store_id: store.scalevStoreId,
      confirmed_time_since: startUtc.toISOString(),
      confirmed_time_until: endUtc.toISOString(),
    });

    // Scalev MCP `list_order` filter confirmed_time_*-nya ga reliable — sering bocor
    // return order dari hari lain. Client-side filter lagi biar match dashboard Scalev
    // (yang count by created_at, tapi praktiknya hampir match by confirmed_time juga).
    const orders = rawOrders.filter((o) => {
      if (!o.confirmed_time) return false;
      const ct = new Date(o.confirmed_time);
      return ct >= startUtc && ct <= endUtc;
    });

    stats.fetched += orders.length;

    const unmappedSetForStore = new Set<string>();
    const pendingRowsForStore: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];
    let itemCountForStore = 0;

    for (const order of orders) {
      const status = (order.status ?? "").toLowerCase().trim();
      if (!VALID_SALES_STATUSES.has(status)) {
        stats.skippedStatus++;
        continue;
      }
      stats.validStatus++;
      const variants = order.final_variants ?? {};
      if (Object.keys(variants).length === 0) {
        stats.skippedNoVariants++;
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
          if (!stats.unmapped.includes(itemName)) stats.unmapped.push(itemName);
          pendingRowsForStore.push({
            itemName,
            orderDate: targetDate,
            quantity: qty,
            source: "scalev",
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

    // Persist unmapped + parking-lot tagged dengan storeId toko ini
    await bulkUpsertUnmappedItems(unmappedSetForStore, "scalev", store.id);
    if (pendingRowsForStore.length > 0) {
      await prisma.pendingScalevSale.createMany({ data: pendingRowsForStore });
    }

    stats.perStore.push({
      name: store.name,
      storeId: store.scalevStoreId,
      orderCount: orders.length,
      itemCount: itemCountForStore,
      unmapped: unmappedSetForStore.size,
    });
  }

  // 5. Atomic replace: delete + insert di satu transaction pendek.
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
