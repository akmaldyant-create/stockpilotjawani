// Reproduce full sync logic for May 14 with detailed step logging.
// Writes to DB just like real sync. After running: check DailySales count.

import { prisma } from "../src/lib/prisma";
import { listOrders } from "../src/lib/scalev-client";

const VALID_SALES_STATUSES = new Set([
  "confirmed",
  "ready",
  "in_process",
  "shipped",
  "shipped_rts",
  "completed",
]);

async function main() {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  const targetDate = new Date(Date.UTC(2026, 4, 14));
  const startUtc = new Date(Date.UTC(2026, 4, 14, 0, 0, 0) - WIB_OFFSET_MS);
  const endUtc = new Date(Date.UTC(2026, 4, 14, 23, 59, 59, 999) - WIB_OFFSET_MS);

  console.log(`[1] targetDate: ${targetDate.toISOString()}`);

  // Step 2: delete existing
  const del = await prisma.dailySales.deleteMany({
    where: { channel: "scalev", date: targetDate },
  });
  console.log(`[2] deleteMany result: ${del.count} rows`);

  // Step 3: load mappings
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
  console.log(`[3] mappings: ${mappingLookup.size}`);

  // Step 4: fetch all stores
  const onStores = await prisma.scalevStore.findMany({
    where: { requireMapping: true },
    select: { id: true, scalevStoreId: true, name: true },
  });

  const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();

  for (const store of onStores) {
    const orders = await listOrders({
      store_id: store.scalevStoreId,
      confirmed_time_since: startUtc.toISOString(),
      confirmed_time_until: endUtc.toISOString(),
    });

    let mapped = 0;
    let unmapped = 0;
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
          unmapped++;
          continue;
        }
        mapped++;
        for (const p of products) {
          const actualQty = qty * p.qtyPerOrder;
          const key = `${p.id}_${targetDate.toISOString()}`;
          const ex = salesMap.get(key);
          if (ex) ex.qty += actualQty;
          else salesMap.set(key, { productId: p.id, date: targetDate, qty: actualQty });
        }
      }
    }
    console.log(`[4] ${store.name}: orders=${orders.length} mapped=${mapped} unmapped=${unmapped}`);
  }

  // Step 5: createMany
  const createRows = [...salesMap.values()].map((s) => ({
    productId: s.productId,
    date: s.date,
    channel: "scalev",
    quantity: s.qty,
  }));
  console.log(`[5] salesMap size: ${salesMap.size}, total qty: ${createRows.reduce((s, r) => s + r.quantity, 0)}`);

  if (createRows.length > 0) {
    try {
      const result = await prisma.dailySales.createMany({ data: createRows });
      console.log(`[5] createMany result: ${result.count} rows inserted`);
    } catch (e) {
      console.error(`[5] createMany ERROR:`, e);
    }
  }

  // Step 6: verify
  const finalCount = await prisma.dailySales.count({
    where: { date: targetDate, channel: "scalev" },
  });
  console.log(`[6] Final DB count: ${finalCount}`);
}

main().catch(console.error).finally(() => prisma.$disconnect());
