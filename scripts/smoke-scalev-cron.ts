// Smoke test cron: jalanin doSync logic langsung tanpa lewat HTTP.
// Run: npx tsx -r dotenv/config scripts/smoke-scalev-cron.ts [YYYY-MM-DD]

import { PrismaClient } from "@prisma/client";
import { flushPendingScalevSalesForItem } from "../src/lib/upload-helpers";
import { bulkUpsertUnmappedItems } from "../src/lib/bulk-unmapped";
import { listOrders } from "../src/lib/scalev-client";

const prisma = new PrismaClient();
const VALID_SALES_STATUSES = new Set([
  "confirmed",
  "ready",
  "in_process",
  "shipped",
  "shipped_rts",
  "completed",
]);

function resolveTargetDate(dateParam: string | null) {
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

async function main() {
  const dateArg = process.argv[2] ?? null;
  const { wibDateStr, startUtc, endUtc, targetDate } = resolveTargetDate(dateArg);
  console.log(`Target WIB date: ${wibDateStr} (UTC ${startUtc.toISOString()} → ${endUtc.toISOString()})`);

  const onStores = await prisma.scalevStore.findMany({
    where: { requireMapping: true },
    select: { id: true, scalevStoreId: true, name: true },
  });
  console.log(`On stores: ${onStores.length}`);
  for (const s of onStores) console.log(`  - ${s.name} (${s.scalevStoreId})`);

  if (onStores.length === 0) {
    console.log("No On stores — exit");
    return;
  }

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
  console.log(`Loaded ${savedMappings.length} mappings\n`);

  const del = await prisma.dailySales.deleteMany({
    where: { channel: "scalev", date: targetDate },
  });
  console.log(`Deleted ${del.count} existing DailySales rows for ${wibDateStr}\n`);

  const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();
  let totalOrders = 0;
  let totalItems = 0;
  let totalUnmapped = 0;
  const allMatched: Record<string, string> = {};

  for (const store of onStores) {
    console.log(`=== ${store.name} (${store.scalevStoreId}) ===`);
    const orders = await listOrders({
      store_id: store.scalevStoreId,
      confirmed_time_since: startUtc.toISOString(),
      confirmed_time_until: endUtc.toISOString(),
    });
    console.log(`  Orders fetched: ${orders.length}`);
    totalOrders += orders.length;

    const unmappedSet = new Set<string>();
    const pendingRows: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];
    let itemCount = 0;

    for (const order of orders) {
      const status = (order.status ?? "").toLowerCase().trim();
      if (!VALID_SALES_STATUSES.has(status)) continue;
      const variants = order.final_variants ?? {};
      for (const [rawName, rawQty] of Object.entries(variants)) {
        const itemName = rawName.trim();
        const qty = Number(rawQty) || 0;
        if (!itemName || qty <= 0) continue;
        itemCount++;

        const products = mappingLookup.get(itemName.toLowerCase().trim());
        if (!products) {
          unmappedSet.add(itemName);
          pendingRows.push({ itemName, orderDate: targetDate, quantity: qty, source: "scalev" });
          continue;
        }
        allMatched[itemName] = products.map((p) => p.sku).join(", ");
        for (const product of products) {
          const actualQty = qty * product.qtyPerOrder;
          const key = `${product.id}_${targetDate.toISOString()}`;
          const existing = salesMap.get(key);
          if (existing) existing.qty += actualQty;
          else salesMap.set(key, { productId: product.id, date: targetDate, qty: actualQty });
        }
      }
    }

    console.log(`  Items: ${itemCount}, Unmapped: ${unmappedSet.size}`);
    totalItems += itemCount;
    totalUnmapped += unmappedSet.size;

    await bulkUpsertUnmappedItems(unmappedSet, "scalev", store.id);
    if (pendingRows.length > 0) {
      await prisma.pendingScalevSale.createMany({ data: pendingRows });
    }
    await prisma.scalevStore.update({
      where: { id: store.id },
      data: { lastOrderSyncAt: new Date() },
    });
  }

  const createRows = [...salesMap.values()].map((s) => ({
    productId: s.productId,
    date: s.date,
    channel: "scalev",
    quantity: s.qty,
  }));
  if (createRows.length > 0) await prisma.dailySales.createMany({ data: createRows });
  console.log(`\nInserted ${createRows.length} DailySales rows`);

  for (const itemName of Object.keys(allMatched)) {
    await flushPendingScalevSalesForItem(itemName);
  }

  console.log(`\n=== SUMMARY ===`);
  console.log(`Total orders: ${totalOrders}`);
  console.log(`Total items: ${totalItems}`);
  console.log(`Unique unmapped: ${totalUnmapped}`);
  console.log(`DailySales rows inserted: ${createRows.length}`);
}

main()
  .catch((e) => {
    console.error("FAILED:", e?.message ?? e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
