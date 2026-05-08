/**
 * Rollback ReturnLog untuk 35 resi gap-positif (scan tercatat sebelum arrived_at).
 * Asumsi: ReturnLog ini dibuat sebelum paket fisik sampai → scan-nya prematur,
 * inflow-nya juga prematur. Harus dirollback.
 *
 * Per ReturnLog (GOOD/DIFFERENT, semua 35 di kelompok ini):
 *   - decrement Inventory.quantity per item (kebalikan recordInflow)
 *   - decrement StockMutation.inQty per item, pada tanggal log.createdAt
 *   - delete ReturnLog (cascade items)
 *
 * PendingReturn dibiarkan utuh — bakal muncul lagi sebagai "Belum" supaya bisa
 * di-scan ulang saat paket fisik sungguhan datang.
 *
 * Run preview:  npx tsx --env-file=.env.local scripts/rollback-positive-gap-returns.ts
 * Run execute:  npx tsx --env-file=.env.local scripts/rollback-positive-gap-returns.ts --confirm
 */
import { PrismaClient, ReturnCondition } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const confirm = process.argv.includes("--confirm");
  const skipRollback = process.argv.includes("--no-rollback");

  // 1. Cari 35 (atau berapa pun) duplikat gap positif
  const pending = await prisma.pendingReturn.findMany({
    where: { receivedAt: null },
    select: { id: true, resi: true, arrivedAt: true, warehouseId: true },
  });
  const resiList = pending.map((p) => p.resi);
  const logs = await prisma.returnLog.findMany({
    where: { resi: { in: resiList } },
    include: { items: true },
    orderBy: { createdAt: "desc" },
  });
  const logByResi = new Map<string, typeof logs[number]>();
  for (const l of logs) if (!logByResi.has(l.resi)) logByResi.set(l.resi, l);

  const targets = pending
    .filter((p) => {
      const log = logByResi.get(p.resi);
      return log && p.arrivedAt && p.arrivedAt.getTime() > log.createdAt.getTime();
    })
    .map((p) => ({ pending: p, log: logByResi.get(p.resi)! }));

  console.log(`\nTarget rollback: ${targets.length} ReturnLog\n`);

  // 2. Aggregate impact per (productId, warehouseId, date)
  type Key = string;
  const stockMutationDelta = new Map<Key, { productId: string; warehouseId: string; date: Date; qty: number }>();
  const inventoryDelta = new Map<string, { productId: string; warehouseId: string; qty: number }>();
  const conditionCounts: Record<string, number> = {};
  let willRollback = 0;
  let willDeleteOnly = 0;

  for (const { log } of targets) {
    conditionCounts[log.condition] = (conditionCounts[log.condition] ?? 0) + 1;
    // Inflow cuma dipanggil utk GOOD/DIFFERENT (lihat src/app/api/returns/route.ts:107)
    const isInflowed = log.condition === ReturnCondition.GOOD || log.condition === ReturnCondition.DIFFERENT;
    if (isInflowed) willRollback++;
    else willDeleteOnly++;

    const dateNormalized = new Date(log.createdAt.getFullYear(), log.createdAt.getMonth(), log.createdAt.getDate());
    for (const item of log.items) {
      if (isInflowed) {
        const smKey = `${item.productId}|${log.warehouseId}|${dateNormalized.toISOString()}`;
        const sm = stockMutationDelta.get(smKey) ?? { productId: item.productId, warehouseId: log.warehouseId, date: dateNormalized, qty: 0 };
        sm.qty += item.quantity;
        stockMutationDelta.set(smKey, sm);

        const invKey = `${item.productId}|${log.warehouseId}`;
        const inv = inventoryDelta.get(invKey) ?? { productId: item.productId, warehouseId: log.warehouseId, qty: 0 };
        inv.qty += item.quantity;
        inventoryDelta.set(invKey, inv);
      }
    }
  }

  console.log(`Breakdown kondisi: ${JSON.stringify(conditionCounts)}`);
  console.log(`  Akan rollback inflow & delete: ${willRollback}`);
  console.log(`  Hanya delete (DAMAGED — ga ada inflow): ${willDeleteOnly}`);
  console.log(`\nDampak stok (akan dikurangi):`);
  console.log(`  Inventory rows yang ke-decrement: ${inventoryDelta.size}`);
  console.log(`  StockMutation rows yang ke-decrement: ${stockMutationDelta.size}`);
  let totalQtyRolled = 0;
  for (const inv of inventoryDelta.values()) totalQtyRolled += inv.qty;
  console.log(`  Total qty unit yang dikurangi dari inventory: ${totalQtyRolled}`);

  if (!confirm) {
    console.log(`\n[DRY RUN] Lihat dampak per produk:\n`);
    const products = await prisma.product.findMany({
      where: { id: { in: [...new Set([...inventoryDelta.values()].map((i) => i.productId))] } },
      select: { id: true, sku: true, name: true },
    });
    const prodById = new Map(products.map((p) => [p.id, p]));
    const sorted = [...inventoryDelta.values()].sort((a, b) => b.qty - a.qty);
    console.log("SKU".padEnd(28) + "WAREHOUSE_ID".padEnd(28) + "QTY ↓");
    console.log("-".repeat(70));
    for (const inv of sorted) {
      const p = prodById.get(inv.productId);
      console.log(
        (p?.sku ?? inv.productId).padEnd(28) +
          inv.warehouseId.slice(0, 26).padEnd(28) +
          String(inv.qty).padStart(5)
      );
    }
    console.log(`\nUlangi dengan --confirm untuk eksekusi.`);
    await prisma.$disconnect();
    return;
  }

  // 3. EXECUTE
  console.log(`\n[EXECUTE] Rollback + delete…`);
  let processed = 0;
  for (const { log } of targets) {
    const isInflowed = log.condition === ReturnCondition.GOOD || log.condition === ReturnCondition.DIFFERENT;
    const dateNormalized = new Date(log.createdAt.getFullYear(), log.createdAt.getMonth(), log.createdAt.getDate());

    await prisma.$transaction(async (tx) => {
      if (isInflowed && !skipRollback) {
        for (const item of log.items) {
          await tx.stockMutation.update({
            where: {
              productId_warehouseId_date: {
                productId: item.productId,
                warehouseId: log.warehouseId,
                date: dateNormalized,
              },
            },
            data: { inQty: { decrement: item.quantity } },
          });
          await tx.inventory.update({
            where: {
              productId_warehouseId: {
                productId: item.productId,
                warehouseId: log.warehouseId,
              },
            },
            data: { quantity: { decrement: item.quantity } },
          });
        }
      }
      await tx.returnLog.delete({ where: { id: log.id } });
    });
    processed++;
  }
  console.log(`✓ Rollback + delete selesai untuk ${processed} ReturnLog.`);
  console.log(`  35 PendingReturn dibiarkan utuh (akan muncul lagi di Riwayat Retur sebagai "Belum").`);

  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  prisma.$disconnect();
  process.exit(1);
});
