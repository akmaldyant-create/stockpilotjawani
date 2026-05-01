// One-off: import HPP dari Google Sheet "Lengkapi HPP dong!" ke Product.manualHpp
//
// Usage:
//   npx tsx scripts/import-hpp-from-sheet.ts --dry-run
//   npx tsx scripts/import-hpp-from-sheet.ts
//
// Source data: scripts/data/hpp-from-sheet-2026-04-30.json
// Match by: Product.sku (exact match). Unmatched SKUs di-log, ga error.

import { PrismaClient, Prisma } from "@prisma/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const prisma = new PrismaClient();
const dryRun = process.argv.includes("--dry-run");

type Row = { sku: string; hpp: number };

async function main() {
  const dataPath = join(__dirname, "data", "hpp-from-sheet-2026-04-30.json");
  const rows: Row[] = JSON.parse(readFileSync(dataPath, "utf-8"));
  console.log(`Loaded ${rows.length} rows from ${dataPath}`);
  console.log(dryRun ? "DRY RUN — no DB writes" : "LIVE RUN — will update DB");

  let updated = 0;
  const unmatched: string[] = [];

  for (const row of rows) {
    if (!Number.isFinite(row.hpp) || row.hpp <= 0) continue;
    if (dryRun) {
      const exists = await prisma.product.findUnique({
        where: { sku: row.sku },
        select: { id: true },
      });
      if (exists) updated++;
      else unmatched.push(row.sku);
      continue;
    }
    try {
      await prisma.product.update({
        where: { sku: row.sku },
        data: { manualHpp: row.hpp },
      });
      updated++;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
        unmatched.push(row.sku);
      } else {
        throw e;
      }
    }
  }

  console.log("---");
  console.log(`Updated: ${updated}`);
  console.log(`Unmatched (SKU not in DB): ${unmatched.length}`);
  if (unmatched.length > 0) {
    console.log("Unmatched SKUs:");
    for (const sku of unmatched) console.log(`  - ${sku}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
