// Report read-only buat rollout hard gate: apa yang perlu dibereskan supaya hari-1
// ga jadi tembok blokir. TIDAK menulis apa-apa.
// npx tsx --env-file=.env --env-file=.env.local scripts/mac-sync/remediate-cost-basis.ts
import { prisma } from "../../src/lib/prisma";
import { getHppAsOfResolver } from "../../src/lib/hpp";

(async () => {
  // 1. Stok minus → akan langsung ke-block hard gate sampai stok dibenerin (terima PO / opname).
  const neg = await prisma.inventory.findMany({
    where: { quantity: { lt: 0 }, product: { isActive: true } },
    select: { quantity: true, product: { select: { sku: true, name: true } }, warehouse: { select: { name: true } } },
    orderBy: { quantity: "asc" },
  });
  console.log(`\n=== STOK MINUS (akan ke-block hard gate): ${neg.length} produk-gudang ===`);
  for (const i of neg.slice(0, 60)) console.log(`  ${i.product.sku} @ ${i.warehouse.name}: ${i.quantity}  (${i.product.name})`);

  // 2. PO PAID belum diterima → kandidat di-terima dgn tanggal sampai yang benar.
  const paid = await prisma.purchaseOrder.findMany({
    where: { status: "PAID" },
    select: { poNumber: true, orderDate: true, warehouse: { select: { name: true } }, items: { select: { quantity: true, product: { select: { sku: true } } } } },
    orderBy: { orderDate: "asc" },
  });
  console.log(`\n=== PO PAID belum diterima: ${paid.length} ===`);
  for (const po of paid.slice(0, 60)) {
    console.log(`  ${po.poNumber} @ ${po.warehouse?.name ?? "-"} (order ${po.orderDate.toISOString().slice(0,10)}): ${po.items.map(i => `${i.product.sku}×${i.quantity}`).join(", ").slice(0, 90)}`);
  }

  // 3. Produk outflow yang BENER-BENER tanpa cost basis (source=null) → perlu manualHpp / PO.
  const resolve = await getHppAsOfResolver();
  const rows = await prisma.stockMutation.findMany({ where: { outQty: { gt: 0 } }, select: { productId: true, date: true } });
  const missing = new Set<string>();
  for (const m of rows) if (resolve(m.productId, m.date).source === null) missing.add(m.productId);
  const mp = await prisma.product.findMany({ where: { id: { in: [...missing] } }, select: { sku: true, name: true } });
  console.log(`\n=== Produk outflow TANPA cost basis sama sekali (set manualHpp / bikin PO): ${mp.length} ===`);
  for (const p of mp) console.log(`  ${p.sku} — ${p.name}`);
})().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
