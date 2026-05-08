/**
 * Rebuild PendingReturnItem dari rawItemName yang sudah tersimpan di PendingReturn.
 *
 * Use case: 507 PendingReturn punya rawItemName non-empty + mapping sekarang ada di
 * ScalevMapping, tapi items kosong (kemungkinan disync sebelum mapping ditambah).
 *
 * Logika sama persis dengan sync (parseGoodsDescription + lookup ScalevMapping +
 * include qtyPerOrder), tapi tanpa hit API Mengantar.
 *
 * Run preview:  npx tsx --env-file=.env.local scripts/rebuild-pending-items.ts
 * Run execute:  npx tsx --env-file=.env.local scripts/rebuild-pending-items.ts --confirm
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
  const confirm = process.argv.includes("--confirm");

  const targets = await prisma.pendingReturn.findMany({
    where: { receivedAt: null, items: { none: {} }, rawItemName: { not: null } },
    select: { id: true, resi: true, rawItemName: true },
  });
  console.log(`\nTarget rebuild: ${targets.length} PendingReturn dengan items kosong + rawItemName ada.\n`);

  // Load semua mapping (sama spt sync)
  const mappings = await prisma.scalevMapping.findMany({
    include: { product: { select: { id: true, sku: true } } },
  });
  const mappingLookup = new Map<string, { id: string; qtyPerOrder: number }[]>();
  for (const m of mappings) {
    const key = m.itemName.toLowerCase().trim();
    const entry = { id: m.product.id, qtyPerOrder: m.qtyPerOrder };
    const arr = mappingLookup.get(key) ?? [];
    arr.push(entry);
    mappingLookup.set(key, arr);
  }

  let willInsert = 0;
  let stillUnmapped = 0;
  const itemsToCreate: { id: string; resi: string; items: { productId: string; quantity: number }[] }[] = [];

  for (const t of targets) {
    const segments = parseGoodsDescription(t.rawItemName!);
    const items: { productId: string; quantity: number }[] = [];
    for (const seg of segments) {
      const products = mappingLookup.get(seg.name.toLowerCase().trim());
      if (!products) continue;
      for (const product of products) {
        const actualQty = seg.qty * product.qtyPerOrder;
        const existing = items.find((i) => i.productId === product.id);
        if (existing) existing.quantity += actualQty;
        else items.push({ productId: product.id, quantity: actualQty });
      }
    }
    if (items.length === 0) {
      stillUnmapped++;
    } else {
      willInsert++;
      itemsToCreate.push({ id: t.id, resi: t.resi, items });
    }
  }

  console.log(`Akan insert items untuk: ${willInsert} resi`);
  console.log(`Tetap kosong (mapping belum ada / parser fail): ${stillUnmapped}\n`);

  console.log(`Sample 5 yang akan di-insert:`);
  for (const x of itemsToCreate.slice(0, 5)) {
    console.log(`  ${x.resi}: ${x.items.length} item — ${x.items.map((i) => `${i.productId.slice(0,8)}×${i.quantity}`).join(", ")}`);
  }

  if (!confirm) {
    console.log(`\n[DRY RUN] Tambah --confirm untuk eksekusi.`);
    await prisma.$disconnect();
    return;
  }

  console.log(`\n[EXECUTE] Inserting items…`);
  let processed = 0;
  const CHUNK = 20;
  for (let i = 0; i < itemsToCreate.length; i += CHUNK) {
    const chunk = itemsToCreate.slice(i, i + CHUNK);
    await Promise.all(
      chunk.map((x) =>
        prisma.pendingReturnItem.createMany({
          data: x.items.map((it) => ({
            pendingReturnId: x.id,
            productId: it.productId,
            quantity: it.quantity,
          })),
        })
      )
    );
    processed += chunk.length;
    if (processed % 100 === 0 || processed === itemsToCreate.length) {
      console.log(`  ${processed}/${itemsToCreate.length}…`);
    }
  }
  console.log(`✓ Inserted items untuk ${processed} PendingReturn.`);

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
