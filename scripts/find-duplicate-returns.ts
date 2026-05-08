/**
 * Cari resi yang punya BOTH ReturnLog (sudah dipindai diterima) DAN PendingReturn
 * dengan receivedAt=null (masih dianggap pending oleh sync). Ini bug: setelah scan
 * manual, sync RTS bisa bikin pending baru karena sebelumnya pending belum exist.
 *
 * Run: npx tsx scripts/find-duplicate-returns.ts
 *      (set DATABASE_URL via env)
 *
 * Output: list resi duplikat + tanggal scan + tanggal sync + selisih hari + gudang
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function fmt(d: Date | null | undefined): string {
  if (!d) return "-";
  return new Date(d).toISOString().slice(0, 16).replace("T", " ");
}

async function main() {
  console.log("\nCari resi dengan ReturnLog + PendingReturn (receivedAt=null) sekaligus…\n");

  // Ambil semua PendingReturn yang belum diterima
  const pending = await prisma.pendingReturn.findMany({
    where: { receivedAt: null },
    select: {
      id: true,
      resi: true,
      channel: true,
      syncedAt: true,
      arrivedAt: true,
      warehouse: { select: { name: true } },
    },
    orderBy: { syncedAt: "desc" },
  });

  if (pending.length === 0) {
    console.log("Tidak ada PendingReturn yang receivedAt=null.");
    await prisma.$disconnect();
    return;
  }

  // Cari ReturnLog untuk semua resi tsb
  const resiList = pending.map((p) => p.resi);
  const returnLogs = await prisma.returnLog.findMany({
    where: { resi: { in: resiList } },
    select: {
      id: true,
      resi: true,
      condition: true,
      createdAt: true,
      packedByName: true,
      warehouse: { select: { name: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  // Group ReturnLog by resi (bisa lebih dari satu kalau di-scan ulang, ambil yg terbaru)
  const logByResi = new Map<string, typeof returnLogs[number]>();
  for (const log of returnLogs) {
    if (!logByResi.has(log.resi)) logByResi.set(log.resi, log);
  }

  const onlyPositive = process.argv.includes("--positive");
  const onlyNegative = process.argv.includes("--negative");

  let duplicates = pending
    .filter((p) => logByResi.has(p.resi))
    .map((p) => ({
      pending: p,
      log: logByResi.get(p.resi)!,
    }));

  if (onlyPositive) {
    duplicates = duplicates.filter((d) => {
      const arrived = d.pending.arrivedAt;
      return arrived && arrived.getTime() > d.log.createdAt.getTime();
    });
  } else if (onlyNegative) {
    duplicates = duplicates.filter((d) => {
      const arrived = d.pending.arrivedAt;
      return arrived && arrived.getTime() < d.log.createdAt.getTime();
    });
  }

  console.log(`Total PendingReturn (receivedAt=null): ${pending.length}`);
  const filterLabel = onlyPositive ? " (gap positif: scan sebelum arrived)" : onlyNegative ? " (gap negatif: arrived sebelum scan)" : "";
  console.log(`Yang juga punya ReturnLog (= duplikat)${filterLabel}: ${duplicates.length}\n`);

  if (duplicates.length === 0) {
    await prisma.$disconnect();
    return;
  }

  console.log(
    "RESI".padEnd(20) +
      "GUDANG".padEnd(10) +
      "SCAN_AT".padEnd(18) +
      "ARRIVED_AT".padEnd(18) +
      "GAP_DAYS".padEnd(10) +
      "KONDISI".padEnd(10) +
      "PACKER"
  );
  console.log("-".repeat(110));

  // Hitung gap pakai arrivedAt (lastStatusChange dari Mengantar) - ReturnLog.createdAt.
  // Positif = arrivedAt setelah scan (anomali: API ngabarin kembali setelah barang sudah masuk)
  // Negatif = arrivedAt sebelum scan (normal: barang RTS dulu di Mengantar, baru scan masuk gudang)
  // Sort by absolute gap descending biar kasus paling aneh muncul duluan
  const gap = (d: typeof duplicates[number]) => {
    const arrived = d.pending.arrivedAt;
    if (!arrived) return Number.NEGATIVE_INFINITY;
    return arrived.getTime() - d.log.createdAt.getTime();
  };
  duplicates.sort((a, b) => Math.abs(gap(b)) - Math.abs(gap(a)));

  for (const d of duplicates) {
    const arrived = d.pending.arrivedAt;
    const gapDays = arrived
      ? ((arrived.getTime() - d.log.createdAt.getTime()) / 86400000).toFixed(1)
      : "-";
    console.log(
      d.pending.resi.padEnd(20) +
        (d.pending.warehouse?.name ?? "-").padEnd(10) +
        fmt(d.log.createdAt).padEnd(18) +
        fmt(arrived).padEnd(18) +
        gapDays.padEnd(10) +
        (d.log.condition ?? "-").padEnd(10) +
        (d.log.packedByName ?? "-")
    );
  }

  console.log("-".repeat(110));
  console.log(
    `\nFix: link semua PendingReturn ini ke ReturnLog-nya (set receivedAt = ReturnLog.createdAt + receivedReturnLogId = ReturnLog.id).`
  );
  console.log("Mau apply fix? Jalankan: npx tsx scripts/find-duplicate-returns.ts --fix\n");

  if (process.argv.includes("--fix")) {
    console.log("Applying fix (link)…");
    let fixed = 0;
    for (const d of duplicates) {
      await prisma.pendingReturn.update({
        where: { id: d.pending.id },
        data: {
          receivedAt: d.log.createdAt,
          receivedReturnLogId: d.log.id,
        },
      });
      fixed++;
    }
    console.log(`✓ Fixed ${fixed} PendingReturn (linked ke ReturnLog).`);
  } else if (process.argv.includes("--delete")) {
    if (!onlyNegative && !onlyPositive) {
      console.log("Refusing to --delete tanpa filter --negative/--positive (terlalu broad).");
      await prisma.$disconnect();
      return;
    }
    console.log(`Deleting ${duplicates.length} PendingReturn (cascade ke items)…`);
    const ids = duplicates.map((d) => d.pending.id);
    const CHUNK = 100;
    let deleted = 0;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const res = await prisma.pendingReturn.deleteMany({ where: { id: { in: chunk } } });
      deleted += res.count;
    }
    console.log(`✓ Deleted ${deleted} PendingReturn.`);
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  prisma.$disconnect();
  process.exit(1);
});
