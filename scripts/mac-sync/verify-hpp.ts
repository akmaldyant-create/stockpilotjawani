// Verifikasi read-only: committed-cost fallback nutup HPP=0.
// npx tsx --env-file=.env --env-file=.env.local scripts/mac-sync/verify-hpp.ts
import { getHppAsOfResolver } from "../../src/lib/hpp";
import { prisma } from "../../src/lib/prisma";

(async () => {
  const resolve = await getHppAsOfResolver();

  const p = await prisma.product.findUnique({ where: { sku: "OTM-CDP-TL" }, select: { id: true, sku: true } });
  if (p) console.log("OTM-CDP-TL @2026-06-06:", JSON.stringify(resolve(p.id, new Date("2026-06-06"))));

  const rows = await prisma.stockMutation.findMany({ where: { outQty: { gt: 0 } }, select: { productId: true, date: true, outQty: true } });
  const tally: Record<string, number> = { received: 0, manual: 0, committed: 0, none: 0 };
  let noneUnits = 0;
  for (const m of rows) {
    const r = resolve(m.productId, m.date);
    const key = r.source ?? "none";
    tally[key] = (tally[key] ?? 0) + 1;
    if (r.source === null) noneUnits += m.outQty;
  }
  console.log(`outflow rows by HPP source (${rows.length} total):`, JSON.stringify(tally));
  console.log(`still-missing (source=null): ${tally.none} rows, ${noneUnits} units`);
})().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
