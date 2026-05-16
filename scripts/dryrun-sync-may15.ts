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
  const targetDate = new Date(Date.UTC(2026, 4, 15));
  const startUtc = new Date(Date.UTC(2026, 4, 15, 0, 0, 0) - WIB_OFFSET_MS);
  const endUtc = new Date(Date.UTC(2026, 4, 15, 23, 59, 59, 999) - WIB_OFFSET_MS);

  console.log("targetDate:", targetDate.toISOString());
  console.log("window WIB 15 Mei:", startUtc.toISOString(), "→", endUtc.toISOString());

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
    const existing = mappingLookup.get(key);
    if (existing) existing.push(entry);
    else mappingLookup.set(key, [entry]);
  }
  console.log(`mapping entries: ${mappingLookup.size}, On stores: ${onStores.length}\n`);

  const t0 = Date.now();
  console.log("Fetching all orders (1 paginate loop, no store filter)...");
  const rawAll = await listOrders({
    confirmed_time_since: startUtc.toISOString(),
    confirmed_time_until: endUtc.toISOString(),
  });
  console.log(`Fetched ${rawAll.length} orders in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  const inWindowOnStore = rawAll.filter((o) => {
    if (!o.confirmed_time) return false;
    const ct = new Date(o.confirmed_time);
    if (ct < startUtc || ct > endUtc) return false;
    const sid = o.store?.id;
    return sid != null && onStoreIds.has(sid);
  });
  console.log(`After window+On filter: ${inWindowOnStore.length}\n`);

  const ordersByStore = new Map<number, typeof inWindowOnStore>();
  for (const o of inWindowOnStore) {
    const sid = o.store!.id;
    const arr = ordersByStore.get(sid) ?? [];
    arr.push(o);
    ordersByStore.set(sid, arr);
  }

  const salesMap = new Map<string, { productId: string; sku: string; qty: number }>();
  let totalMapped = 0, totalUnmapped = 0;
  const unmappedNames = new Set<string>();

  for (const store of onStores) {
    const orders = ordersByStore.get(store.scalevStoreId) ?? [];
    let valid = 0, skipStat = 0, items = 0, mapped = 0, unmapped = 0;

    for (const order of orders) {
      const status = (order.status ?? "").toLowerCase().trim();
      if (!VALID_SALES_STATUSES.has(status)) { skipStat++; continue; }
      valid++;
      const variants = order.final_variants ?? {};
      for (const [rawName, rawQty] of Object.entries(variants)) {
        const itemName = rawName.trim();
        const qty = Number(rawQty) || 0;
        if (!itemName || qty <= 0) continue;
        items++;
        const products = mappingLookup.get(itemName.toLowerCase().trim());
        if (!products) {
          unmapped++;
          unmappedNames.add(itemName);
          continue;
        }
        mapped++;
        for (const p of products) {
          const actualQty = qty * p.qtyPerOrder;
          const key = `${p.id}_${targetDate.toISOString()}`;
          const ex = salesMap.get(key);
          if (ex) ex.qty += actualQty;
          else salesMap.set(key, { productId: p.id, sku: p.sku, qty: actualQty });
        }
      }
    }

    totalMapped += mapped;
    totalUnmapped += unmapped;

    console.log(
      `${store.name.padEnd(28)}  orders=${String(orders.length).padStart(4)}  valid=${String(valid).padStart(4)}  skipStat=${String(skipStat).padStart(3)}  items=${String(items).padStart(4)}  mapped=${String(mapped).padStart(4)}  unmapped=${String(unmapped).padStart(3)}`
    );
  }

  console.log("\n=== TOTAL ===");
  console.log(`Fetched orders: ${rawAll.length}`);
  console.log(`In-window + On stores: ${inWindowOnStore.length}`);
  console.log(`Mapped: ${totalMapped}, Unmapped: ${totalUnmapped}`);
  console.log(`salesMap entries (akan jadi DailySales): ${salesMap.size}`);
  console.log(`salesMap total qty: ${[...salesMap.values()].reduce((s, e) => s + e.qty, 0)}`);
  console.log(`Unmapped unique names: ${unmappedNames.size}`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
