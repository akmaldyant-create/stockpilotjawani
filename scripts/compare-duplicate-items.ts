/**
 * Bandingkan items di ReturnLog vs PendingReturn untuk resi-resi gap positif
 * (scan tercatat SEBELUM arrived_at). Tujuannya: bedain scan-yang-pakai-info-valid
 * (timing aja yang aneh) vs scan-asal/salah.
 *
 * Run: npx tsx --env-file=.env.local scripts/compare-duplicate-items.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function fmt(d: Date | null | undefined): string {
  if (!d) return "-";
  return new Date(d).toISOString().slice(0, 16).replace("T", " ");
}

function itemsKey(items: { sku: string; quantity: number }[]): string {
  return items
    .map((i) => `${i.sku}×${i.quantity}`)
    .sort()
    .join(", ");
}

async function main() {
  // 1. Ambil PendingReturn (receivedAt=null) yang ada ReturnLog matching, gap positif
  const pending = await prisma.pendingReturn.findMany({
    where: { receivedAt: null },
    select: {
      id: true,
      resi: true,
      arrivedAt: true,
      rawItemName: true,
      warehouse: { select: { name: true } },
      items: { include: { product: { select: { sku: true, name: true } } } },
    },
  });

  const resiList = pending.map((p) => p.resi);
  const returnLogs = await prisma.returnLog.findMany({
    where: { resi: { in: resiList } },
    include: {
      items: { include: { product: { select: { sku: true, name: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });
  const logByResi = new Map<string, typeof returnLogs[number]>();
  for (const log of returnLogs) {
    if (!logByResi.has(log.resi)) logByResi.set(log.resi, log);
  }

  const positiveGapDuplicates = pending
    .filter((p) => {
      const log = logByResi.get(p.resi);
      if (!log) return false;
      if (!p.arrivedAt) return false;
      return p.arrivedAt.getTime() > log.createdAt.getTime();
    })
    .map((p) => ({ pending: p, log: logByResi.get(p.resi)! }));

  console.log(`\nTotal duplikat gap positif: ${positiveGapDuplicates.length}\n`);

  // 2. Compare items
  let matchCount = 0;
  let mismatchCount = 0;
  const mismatches: typeof positiveGapDuplicates = [];

  for (const d of positiveGapDuplicates) {
    const logItems = d.log.items.map((i) => ({ sku: i.product.sku, quantity: i.quantity }));
    const pendingItems = d.pending.items.map((i) => ({ sku: i.product.sku, quantity: i.quantity }));
    const logKey = itemsKey(logItems);
    const pendingKey = itemsKey(pendingItems);
    if (logKey === pendingKey && logKey !== "") {
      matchCount++;
    } else {
      mismatchCount++;
      mismatches.push(d);
    }
  }

  console.log(`Items COCOK (scan info valid, timing aja yg aneh): ${matchCount}`);
  console.log(`Items BEDA / kosong (scan suspicious): ${mismatchCount}\n`);

  console.log("=".repeat(110));
  console.log("DETAIL PER RESI");
  console.log("=".repeat(110));
  for (const d of positiveGapDuplicates) {
    const logItems = d.log.items.map((i) => `${i.product.sku}×${i.quantity}`).sort();
    const pendingItems = d.pending.items.map((i) => `${i.product.sku}×${i.quantity}`).sort();
    const match = itemsKey(d.log.items.map((i) => ({ sku: i.product.sku, quantity: i.quantity }))) ===
      itemsKey(d.pending.items.map((i) => ({ sku: i.product.sku, quantity: i.quantity }))) &&
      logItems.length > 0;
    const gapMs = d.pending.arrivedAt!.getTime() - d.log.createdAt.getTime();
    const gapH = (gapMs / 3600000).toFixed(1);

    console.log(`\n${match ? "[MATCH]" : "[BEDA]"}  ${d.pending.resi}  (gap +${gapH}h, gudang ${d.pending.warehouse?.name})`);
    console.log(`  scan_at:    ${fmt(d.log.createdAt)}  | kondisi: ${d.log.condition} | packer: ${d.log.packedByName ?? "-"}`);
    console.log(`  arrived_at: ${fmt(d.pending.arrivedAt)}  | rawItemName: ${(d.pending.rawItemName ?? "-").slice(0, 80)}`);
    console.log(`  ReturnLog items:   ${logItems.length === 0 ? "(kosong)" : logItems.join(", ")}`);
    console.log(`  PendingReturn:     ${pendingItems.length === 0 ? "(kosong / tidak ke-mapping)" : pendingItems.join(", ")}`);
  }

  console.log("\n" + "=".repeat(110));
  console.log(`Ringkasan: ${matchCount} match | ${mismatchCount} beda dari ${positiveGapDuplicates.length} total`);
  console.log("=".repeat(110));

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  prisma.$disconnect();
  process.exit(1);
});
