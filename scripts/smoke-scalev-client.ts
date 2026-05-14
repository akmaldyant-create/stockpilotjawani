// Smoke test: hit Scalev MCP via client.
// Run: npx tsx -r dotenv/config scripts/smoke-scalev-client.ts

import { listStores, listStoresProducts } from "../src/lib/scalev-client";

async function main() {
  console.log("Fetching stores…");
  const stores = await listStores();
  console.log(`Got ${stores.length} stores:`);
  for (const s of stores.slice(0, 5)) {
    console.log(`  - [${s.id}] ${s.name} (business ${s.business_id})`);
  }

  if (stores.length === 0) return;
  const store = stores.find((s) => s.name.toLowerCase().includes("jawani")) ?? stores[0];
  console.log(`\nFetching products for ${store.name} (${store.id})…`);
  const products = await listStoresProducts(store.id);
  console.log(`Got ${products.length} products. Variant total: ${products.reduce((sum, p) => sum + (p.variants?.length ?? 0), 0)}`);
  for (const p of products.slice(0, 3)) {
    console.log(`  - [${p.id}] ${p.name} (${p.item_type}, ${p.variants?.length ?? 0} variants)`);
    for (const v of (p.variants ?? []).slice(0, 2)) {
      console.log(`      • ${v.name}`);
    }
  }
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
