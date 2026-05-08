/**
 * Audit PendingReturn yang items-nya kosong: kenapa ga ketemu mapping?
 * Bandingkan rawItemName dengan ScalevMapping.itemName.
 *
 * Run: npx tsx --env-file=.env.local scripts/audit-pending-empty-items.ts
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

function parseSingleProduct(desc: string): { name: string; qty: number } {
  const match = desc.match(/\((\d+)\s*Pcs\)\s*$/i);
  if (match) {
    const name = desc.slice(0, match.index!).trim();
    return { name, qty: parseInt(match[1]) };
  }
  return { name: desc.trim(), qty: 1 };
}

function parseGoodsDescription(desc: string): { name: string; qty: number }[] {
  if (!desc.trim()) return [];
  const segments: string[] = [];
  let remaining = desc;
  while (remaining.length > 0) {
    const match = remaining.match(/\(\d+\s*Pcs\)\s*,\s*/i);
    if (match && match.index !== undefined) {
      const endIdx = match.index + match[0].length;
      const segment = remaining.slice(0, match.index + match[0].trimEnd().length).replace(/,\s*$/, "").trim();
      segments.push(segment);
      remaining = remaining.slice(endIdx).trim();
    } else {
      segments.push(remaining.trim());
      break;
    }
  }
  return segments.filter(Boolean).map(parseSingleProduct);
}

async function main() {
  const total = await prisma.pendingReturn.count({ where: { receivedAt: null } });
  const empty = await prisma.pendingReturn.findMany({
    where: { receivedAt: null, items: { none: {} } },
    select: { resi: true, rawItemName: true },
  });
  console.log(`\nTotal PendingReturn (belum diterima): ${total}`);
  console.log(`Tanpa items (kolom Produk kosong di UI): ${empty.length} (${(empty.length / total * 100).toFixed(0)}%)\n`);

  // Categorize
  const noRawItemName = empty.filter((p) => !p.rawItemName || !p.rawItemName.trim());
  const withRaw = empty.filter((p) => p.rawItemName && p.rawItemName.trim());

  console.log(`Pecahan:`);
  console.log(`  Tanpa rawItemName (API ga kasih GOODS_DESC): ${noRawItemName.length}`);
  console.log(`  Punya rawItemName tapi ga ke-mapping: ${withRaw.length}\n`);

  // Untuk yg punya rawItemName, parse & cek mapping
  const mappings = await prisma.scalevMapping.findMany({
    select: { itemName: true, productId: true },
  });
  const mappingKeys = new Set(mappings.map((m) => m.itemName.toLowerCase().trim()));

  const parsedSegmentCounts = new Map<string, number>(); // key=parsed name lowercase, value=jumlah resi yg punya nama ini
  let allMatched = 0;
  let partialMatched = 0;
  let noneMatched = 0;
  for (const p of withRaw) {
    const segments = parseGoodsDescription(p.rawItemName!);
    if (segments.length === 0) continue;
    const matchCount = segments.filter((s) => mappingKeys.has(s.name.toLowerCase().trim())).length;
    if (matchCount === segments.length) allMatched++;
    else if (matchCount === 0) noneMatched++;
    else partialMatched++;

    for (const s of segments) {
      const key = s.name.toLowerCase().trim();
      if (!mappingKeys.has(key)) {
        parsedSegmentCounts.set(key, (parsedSegmentCounts.get(key) ?? 0) + 1);
      }
    }
  }

  console.log(`Dari ${withRaw.length} resi dengan rawItemName:`);
  console.log(`  Semua segment ke-mapping (harusnya items terisi — anomali!): ${allMatched}`);
  console.log(`  Sebagian segment ke-mapping: ${partialMatched}`);
  console.log(`  Sama sekali ga ke-mapping: ${noneMatched}\n`);

  console.log(`Top 30 nama produk YANG SERING MUNCUL DI rawItemName tapi GA ADA di ScalevMapping:`);
  const sorted = [...parsedSegmentCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
  for (const [name, count] of sorted) {
    console.log(`  ${count.toString().padStart(4)}× ${name}`);
  }

  console.log(`\nTotal unique nama yg ga ke-mapping: ${parsedSegmentCounts.size}`);

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
