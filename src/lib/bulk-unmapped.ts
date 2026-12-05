import { prisma } from "@/lib/prisma";

/**
 * Bulk upsert UnmappedItem records efficiently.
 *
 * Sebelumnya: loop `prisma.unmappedItem.upsert(...)` per nama → N queries
 * (1000 nama = 1000 roundtrip ke DB ≈ 30-60 detik).
 *
 * Sekarang: 3 queries total (findMany + updateMany + createMany), regardless of jumlah.
 *
 * Behavior tetap sama:
 *   - Item baru → create dengan orderCount=1
 *   - Item existing → orderCount += 1, lastSeen = now
 */
export type UnmappedItemInput =
  | string
  | { itemName: string; scalevVariantUniqueId?: string | null };

export async function bulkUpsertUnmappedItems(
  itemNames: Iterable<UnmappedItemInput>,
  source: string,
  storeId?: string | null,
) {
  const variantByName = new Map<string, string>();
  const nameSet = new Set<string>();
  for (const entry of itemNames) {
    const itemName = (typeof entry === "string" ? entry : entry.itemName)?.trim();
    if (!itemName) continue;
    nameSet.add(itemName);
    if (typeof entry !== "string") {
      const variantId = entry.scalevVariantUniqueId?.trim();
      if (variantId) variantByName.set(itemName, variantId);
    }
  }
  const names = [...nameSet];
  if (names.length === 0) return { updated: 0, created: 0 };

  const existing = await prisma.unmappedItem.findMany({
    where: { source, itemName: { in: names } },
    select: { id: true, itemName: true },
  });
  const existingByName = new Map(existing.map((e) => [e.itemName, e.id]));

  const toUpdate = names.filter((n) => existingByName.has(n));
  const toCreate = names.filter((n) => !existingByName.has(n));

  // updateMany tidak bisa set scalevVariantUniqueId per-row berbeda, jadi update
  // per nama saat ada variant id; sisanya bulk increment.
  // Sengaja tidak menyentuh `ignoredAt` agar item yang sudah diarsipkan tidak muncul lagi saat re-sync.
  const toUpdateWithoutVariant: string[] = [];
  for (const name of toUpdate) {
    const id = existingByName.get(name)!;
    const variantId = variantByName.get(name);
    if (variantId) {
      await prisma.unmappedItem.update({
        where: { id },
        data: {
          orderCount: { increment: 1 },
          lastSeen: new Date(),
          scalevVariantUniqueId: variantId,
          ...(storeId ? { storeId } : {}),
        },
      });
    } else {
      toUpdateWithoutVariant.push(id);
    }
  }

  if (toUpdateWithoutVariant.length > 0) {
    await prisma.unmappedItem.updateMany({
      where: { id: { in: toUpdateWithoutVariant } },
      data: {
        orderCount: { increment: 1 },
        lastSeen: new Date(),
        ...(storeId ? { storeId } : {}),
      },
    });
  }

  if (toCreate.length > 0) {
    await prisma.unmappedItem.createMany({
      data: toCreate.map((itemName) => ({
        itemName,
        source,
        orderCount: 1,
        storeId: storeId ?? null,
        scalevVariantUniqueId: variantByName.get(itemName) ?? null,
      })),
      skipDuplicates: true,
    });
  }

  return { updated: toUpdate.length, created: toCreate.length };
}

/**
 * Bulk upsert UnmappedShopeeItem records (unique constraint: skuInduk + namaVariasi).
 */
export async function bulkUpsertUnmappedShopeeItems(
  pairs: Iterable<{ skuInduk: string; namaVariasi: string }>,
) {
  const seen = new Set<string>();
  const uniquePairs: { skuInduk: string; namaVariasi: string }[] = [];
  for (const p of pairs) {
    if (!p.skuInduk) continue;
    const key = `${p.skuInduk}|||${p.namaVariasi}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniquePairs.push(p);
  }
  if (uniquePairs.length === 0) return { updated: 0, created: 0 };

  // Fetch existing dengan OR conditions per pair
  const existing = await prisma.unmappedShopeeItem.findMany({
    where: { OR: uniquePairs.map((p) => ({ skuInduk: p.skuInduk, namaVariasi: p.namaVariasi })) },
    select: { id: true, skuInduk: true, namaVariasi: true },
  });
  const existingKeys = new Map(existing.map((e) => [`${e.skuInduk}|||${e.namaVariasi}`, e.id]));

  const toUpdateIds: string[] = [];
  const toCreate: typeof uniquePairs = [];
  for (const p of uniquePairs) {
    const key = `${p.skuInduk}|||${p.namaVariasi}`;
    const id = existingKeys.get(key);
    if (id) toUpdateIds.push(id);
    else toCreate.push(p);
  }

  if (toUpdateIds.length > 0) {
    await prisma.unmappedShopeeItem.updateMany({
      where: { id: { in: toUpdateIds } },
      data: {
        orderCount: { increment: 1 },
        lastSeen: new Date(),
      },
    });
  }

  if (toCreate.length > 0) {
    await prisma.unmappedShopeeItem.createMany({
      data: toCreate.map((p) => ({ skuInduk: p.skuInduk, namaVariasi: p.namaVariasi, orderCount: 1 })),
      skipDuplicates: true,
    });
  }

  return { updated: toUpdateIds.length, created: toCreate.length };
}
