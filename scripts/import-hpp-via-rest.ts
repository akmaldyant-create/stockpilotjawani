// Run: npx tsx -r dotenv/config scripts/import-hpp-via-rest.ts dotenv_config_path=.env.local
//
// Bulk update Product.manualHpp via Supabase REST API (service role).
// Source: scripts/data/hpp-from-sheet-2026-04-30.json
// Doesn't need direct DB connection — works over HTTPS.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const url = process.env.SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url || !key) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

type Row = { sku: string; hpp: number };

async function main() {
  const dataPath = join(__dirname, "data", "hpp-from-sheet-2026-04-30.json");
  const rows: Row[] = JSON.parse(readFileSync(dataPath, "utf-8"));
  console.log(`Loaded ${rows.length} rows`);

  let updated = 0;
  const unmatched: string[] = [];

  for (const row of rows) {
    if (!Number.isFinite(row.hpp) || row.hpp <= 0) continue;
    const { data, error } = await supabase
      .from("Product")
      .update({ manualHpp: row.hpp })
      .eq("sku", row.sku)
      .select("id");
    if (error) {
      console.error(`ERR sku=${row.sku}:`, error.message);
      continue;
    }
    if (!data || data.length === 0) unmatched.push(row.sku);
    else updated++;
  }

  console.log("---");
  console.log(`Updated: ${updated}`);
  console.log(`Unmatched (SKU not in DB): ${unmatched.length}`);
  if (unmatched.length > 0) {
    console.log("Unmatched SKUs:");
    for (const sku of unmatched) console.log(`  - ${sku}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
