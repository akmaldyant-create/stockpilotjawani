// Verifikasi classifyOrdersForSend() terhadap order asli TANPA menulis apa-apa ke DB
// (fungsinya murni baca). Jalankan setelah migrasi scripts/sql/add-stock-check-columns.sql
// diterapkan, SEBELUM menyambungkannya ke send/route.ts secara live.
// Run: npx tsx --env-file=.env.local scripts/check-stock-gate.ts
import { PrismaClient } from "@prisma/client";
import { classifyOrdersForSend } from "../src/lib/mengantar-stock-check";

const prisma = new PrismaClient();

async function main() {
  const rows = await prisma.inputMengantarOrder.findMany({
    where: { bucket: { in: ["ready", "failed"] } },
    take: 20,
    orderBy: { pulledAt: "desc" },
  });
  console.log(`Cek ${rows.length} order (bucket ready/failed)...\n`);

  const classification = await classifyOrdersForSend(prisma, rows);

  for (const r of rows) {
    const c = classification.get(r.scalevOrderId)!;
    console.log(`[${r.orderId}] origin="${r.origin}" goodsDesc="${r.goodsDesc}" qty=${r.quantity}`);
    console.log(`  → ${JSON.stringify(c)}\n`);
  }

  const summary = { proceed: 0, masalah_stok: 0 };
  for (const c of classification.values()) {
    if (c.status === "proceed") summary.proceed++;
    else summary.masalah_stok++;
  }
  console.log("Ringkasan:", summary);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
