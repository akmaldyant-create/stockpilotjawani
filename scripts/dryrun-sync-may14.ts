import { prisma } from "../src/lib/prisma";
import { listOrders } from "../src/lib/scalev-client";

// Replicate logic sync route — TANPA tulis DB. Print diagnostik per step.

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

  console.log("targetDate:", targetDate.toISOString());
  console.log("window:", startUtc.toISOString(), "→", endUtc.toISOString());

  const onStores = await prisma.scalevStore.findMany({
    where: { requireMapping: true },
    select: { id: true, scalevStoreId: true, name: true },
  });

  // Mapping lookup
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
  console.log(`mapping entries: ${mappingLookup.size}\n`);

  const salesMap = new Map<string, { productId: string; sku: string; qty: number }>();
  let totalFetched = 0;
  let totalValidStatus = 0;
  let totalSkippedStatus = 0;
  let totalSkippedNoVariants = 0;
  let totalItemsScanned = 0;
  let totalMapped = 0;
  let totalUnmapped = 0;
  const unmappedNames = new Set<string>();

  for (const store of onStores) {
    const rawOrders = await listOrders({
      store_id: store.scalevStoreId,
      confirmed_time_since: startUtc.toISOString(),
      confirmed_time_until: endUtc.toISOString(),
    });
    const orders = rawOrders.filter((o) => {
      if (!o.confirmed_time) return false;
      const ct = new Date(o.confirmed_time);
      return ct >= startUtc && ct <= endUtc;
    });
    totalFetched += orders.length;
    if (rawOrders.length !== orders.length) {
      console.log(`  [filter dropped ${rawOrders.length - orders.length} orders from ${store.name}]`);
    }

    let storeValid = 0;
    let storeSkippedStatus = 0;
    let storeSkippedNoVar = 0;
    let storeItems = 0;
    let storeMapped = 0;
    let storeUnmapped = 0;

    for (const order of orders) {
      const status = (order.status ?? "").toLowerCase().trim();
      if (!VALID_SALES_STATUSES.has(status)) {
        storeSkippedStatus++;
        continue;
      }
      storeValid++;
      const variants = order.final_variants ?? {};
      if (Object.keys(variants).length === 0) {
        storeSkippedNoVar++;
        continue;
      }
      for (const [rawName, rawQty] of Object.entries(variants)) {
        const itemName = rawName.trim();
        const qty = Number(rawQty) || 0;
        if (!itemName || qty <= 0) continue;
        storeItems++;
        const products = mappingLookup.get(itemName.toLowerCase().trim());
        if (!products) {
          storeUnmapped++;
          unmappedNames.add(itemName);
          continue;
        }
        storeMapped++;
        for (const p of products) {
          const actualQty = qty * p.qtyPerOrder;
          const key = `${p.id}_${targetDate.toISOString()}`;
          const ex = salesMap.get(key);
          if (ex) ex.qty += actualQty;
          else salesMap.set(key, { productId: p.id, sku: p.sku, qty: actualQty });
        }
      }
    }

    totalValidStatus += storeValid;
    totalSkippedStatus += storeSkippedStatus;
    totalSkippedNoVariants += storeSkippedNoVar;
    totalItemsScanned += storeItems;
    totalMapped += storeMapped;
    totalUnmapped += storeUnmapped;

    console.log(
      `${store.name.padEnd(28)}  fetched=${String(orders.length).padStart(4)}  valid=${String(storeValid).padStart(4)}  skipStat=${String(storeSkippedStatus).padStart(3)}  noVar=${String(storeSkippedNoVar).padStart(3)}  items=${String(storeItems).padStart(4)}  mapped=${String(storeMapped).padStart(4)}  unmapped=${String(storeUnmapped).padStart(3)}`
    );
  }

  console.log("\n=== TOTAL ===");
  console.log(`Fetched orders: ${totalFetched}`);
  console.log(`Valid status: ${totalValidStatus}`);
  console.log(`Skipped (status): ${totalSkippedStatus}`);
  console.log(`Skipped (no variants): ${totalSkippedNoVariants}`);
  console.log(`Items scanned: ${totalItemsScanned}`);
  console.log(`Mapped: ${totalMapped}`);
  console.log(`Unmapped: ${totalUnmapped}`);
  console.log(`salesMap entries (akan jadi DailySales): ${salesMap.size}`);
  console.log(`salesMap total qty: ${[...salesMap.values()].reduce((s, e) => s + e.qty, 0)}`);
  console.log(`Unmapped unique names: ${unmappedNames.size}`);
  if (unmappedNames.size > 0 && unmappedNames.size <= 30) {
    console.log("\nUnmapped items:");
    for (const n of unmappedNames) console.log(`  - ${n}`);
  }

  console.log("\n=== Top 10 salesMap ===");
  const top = [...salesMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 10);
  for (const r of top) console.log(`  ${r.sku.padEnd(20)}  qty=${r.qty}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
