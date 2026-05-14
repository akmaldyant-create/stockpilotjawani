// Smoke test: mirror /api/scalev-stores/sync + /api/scalev-stores/[id]/sync-variants
// against the real DB. Run: npx tsx -r dotenv/config scripts/smoke-scalev-sync.ts

import { PrismaClient } from "@prisma/client";
import { listStores, listStoresProducts } from "../src/lib/scalev-client";

const prisma = new PrismaClient();

async function main() {
  console.log("=== Sync stores from Scalev ===");
  const stores = await listStores();
  console.log(`Got ${stores.length} stores from Scalev API`);

  let added = 0;
  let updated = 0;
  for (const s of stores) {
    const existing = await prisma.scalevStore.findUnique({ where: { scalevStoreId: s.id } });
    const data = {
      businessId: s.business_id,
      name: s.name,
      customDomain: s.custom_domain?.full_url ?? null,
      logoUrl: s.logo ?? null,
    };
    if (existing) {
      await prisma.scalevStore.update({ where: { scalevStoreId: s.id }, data });
      updated++;
    } else {
      await prisma.scalevStore.create({ data: { scalevStoreId: s.id, ...data } });
      added++;
    }
  }
  console.log(`Stores: ${added} added, ${updated} updated`);

  // Pick Jawani 1 (id 32083 — kacamata fisik) as test target
  const target = await prisma.scalevStore.findUnique({ where: { scalevStoreId: 32083 } });
  if (!target) {
    console.log("No JAWANI 1 found, skipping variant sync");
    return;
  }

  console.log(`\n=== Sync variants for ${target.name} (${target.scalevStoreId}) ===`);
  const products = await listStoresProducts(target.scalevStoreId);
  console.log(`Got ${products.length} products`);

  const variants: Array<{
    scalevVariantId: number;
    scalevProductId: number;
    variantName: string;
    productName: string;
    itemType: string;
  }> = [];

  for (const p of products) {
    for (const v of p.variants ?? []) {
      if (!v?.name || typeof v.id !== "number") continue;
      variants.push({
        scalevVariantId: v.id,
        scalevProductId: p.id,
        variantName: v.name,
        productName: p.name ?? p.display ?? "",
        itemType: p.item_type,
      });
    }
  }
  console.log(`Flattened ${variants.length} variants`);

  const variantDbIds: string[] = [];
  for (const v of variants) {
    const upserted = await prisma.scalevVariant.upsert({
      where: { scalevVariantId: v.scalevVariantId },
      update: {
        scalevProductId: v.scalevProductId,
        variantName: v.variantName,
        productName: v.productName,
        itemType: v.itemType,
        lastSeenAt: new Date(),
      },
      create: {
        scalevVariantId: v.scalevVariantId,
        scalevProductId: v.scalevProductId,
        variantName: v.variantName,
        productName: v.productName,
        itemType: v.itemType,
      },
    });
    variantDbIds.push(upserted.id);
  }

  await prisma.$transaction([
    prisma.scalevStoreVariant.deleteMany({ where: { storeId: target.id } }),
    prisma.scalevStoreVariant.createMany({
      data: variantDbIds.map((vid) => ({ storeId: target.id, variantId: vid })),
      skipDuplicates: true,
    }),
    prisma.scalevStore.update({
      where: { id: target.id },
      data: { lastSyncedAt: new Date(), requireMapping: true },
    }),
  ]);

  console.log(`Linked ${variantDbIds.length} variants to ${target.name}, requireMapping=true`);

  // Verify: query as /api/scalev-variants would
  const mapped = await prisma.scalevMapping.findMany({ select: { itemName: true } });
  const mappedNames = new Set(mapped.map((m) => m.itemName.toLowerCase().trim()));

  const result = await prisma.scalevVariant.findMany({
    where: { stores: { some: { store: { requireMapping: true } } } },
    take: 5,
  });
  console.log(`\n=== /api/scalev-variants?requireMapping=true preview (top 5) ===`);
  for (const v of result) {
    const isMapped = mappedNames.has(v.variantName.toLowerCase().trim());
    console.log(`  ${isMapped ? "✓" : "✗"} ${v.variantName}`);
  }

  const totalUnmapped = (
    await prisma.scalevVariant.findMany({
      where: { stores: { some: { store: { requireMapping: true } } } },
      select: { variantName: true },
    })
  ).filter((v) => !mappedNames.has(v.variantName.toLowerCase().trim())).length;
  console.log(`\nTotal unmapped variants (require-mapping stores): ${totalUnmapped}`);
}

main()
  .catch((e) => {
    console.error("FAILED:", e?.message ?? e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
