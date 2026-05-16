import { prisma } from "../src/lib/prisma";
import { listOrders } from "../src/lib/scalev-client";

async function main() {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  const startUtc = new Date(Date.UTC(2026, 4, 14, 0, 0, 0) - WIB_OFFSET_MS);
  const endUtc = new Date(Date.UTC(2026, 4, 14, 23, 59, 59, 999) - WIB_OFFSET_MS);

  console.log(`Filter window WIB 14 Mei: ${startUtc.toISOString()} → ${endUtc.toISOString()}\n`);

  // Test JAWANI 1 only (paling banyak ordernya)
  const jawani1 = await prisma.scalevStore.findFirst({
    where: { name: "JAWANI 1" },
    select: { scalevStoreId: true },
  });
  if (!jawani1) throw new Error("JAWANI 1 not found");

  const orders = await listOrders({
    store_id: jawani1.scalevStoreId,
    confirmed_time_since: startUtc.toISOString(),
    confirmed_time_until: endUtc.toISOString(),
  });

  console.log(`Total orders returned: ${orders.length}`);
  console.log(`Cek confirmed_time distribution:\n`);

  let withinWindow = 0;
  let outsideWindow = 0;
  let nullCt = 0;
  const dateBuckets = new Map<string, number>();

  for (const o of orders) {
    const ct = o.confirmed_time;
    if (!ct) {
      nullCt++;
      continue;
    }
    const ctDate = new Date(ct);
    const dateKey = ctDate.toISOString().slice(0, 10);
    dateBuckets.set(dateKey, (dateBuckets.get(dateKey) ?? 0) + 1);

    if (ctDate >= startUtc && ctDate <= endUtc) withinWindow++;
    else outsideWindow++;
  }

  console.log(`confirmed_time NULL: ${nullCt}`);
  console.log(`Within window (14 Mei WIB): ${withinWindow}`);
  console.log(`Outside window: ${outsideWindow}`);
  console.log(`\nconfirmed_time per UTC date:`);
  for (const [d, c] of [...dateBuckets.entries()].sort()) {
    console.log(`  ${d}  ${c}`);
  }

  console.log(`\nSample 5 orders (id, order_id, status, confirmed_time):`);
  for (const o of orders.slice(0, 5)) {
    console.log(`  ${o.id}  ${o.order_id}  ${o.status.padEnd(12)}  ${o.confirmed_time}`);
  }
}

main().catch(console.error).finally(() => prisma.$disconnect());
