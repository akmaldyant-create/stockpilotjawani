import { prisma } from "@/lib/prisma";
import { bulkUpsertUnmappedShopeeItems } from "@/lib/bulk-unmapped";
import { normalizeResi } from "@/lib/rts-courier-rules";
import {
  chunkArray,
  exactShopeeMappingKey,
  normalizeShopeeVariationKey,
} from "@/lib/shopee-kilat";
import { ensureShopeeKilatWarehouse } from "./warehouses";

export interface KilatPdfRowInput {
  resi: string;
  reservationNo?: string | null;
  skuInduk: string;
  namaVariasi: string;
  qty: number;
}

interface MappingEntry {
  productId: string;
  sku: string;
  name: string;
  qtyPerOrder: number;
}

async function loadShopeeMappingIndexes() {
  const savedMappings = await prisma.shopeeMapping.findMany({
    include: { product: { select: { id: true, sku: true, name: true } } },
  });

  const exactMap = new Map<string, MappingEntry[]>();
  const normalizedMap = new Map<string, MappingEntry[]>();

  for (const m of savedMappings) {
    const entry: MappingEntry = {
      productId: m.product.id,
      sku: m.product.sku,
      name: m.product.name,
      qtyPerOrder: m.qtyPerOrder,
    };

    const exactKey = exactShopeeMappingKey(m.skuInduk, m.namaVariasi);
    const exactList = exactMap.get(exactKey);
    if (exactList) exactList.push(entry);
    else exactMap.set(exactKey, [entry]);

    const normKey = normalizeShopeeVariationKey(m.skuInduk, m.namaVariasi);
    const normList = normalizedMap.get(normKey);
    if (normList) normList.push(entry);
    else normalizedMap.set(normKey, [entry]);
  }

  return {
    resolve(skuInduk: string, namaVariasi: string): MappingEntry[] | undefined {
      return (
        exactMap.get(exactShopeeMappingKey(skuInduk, namaVariasi)) ??
        normalizedMap.get(normalizeShopeeVariationKey(skuInduk, namaVariasi))
      );
    },
  };
}

async function findExistingResiSet(resis: string[]): Promise<Set<string>> {
  const existing = new Set<string>();
  for (const batch of chunkArray(resis, 1000)) {
    const rows = await prisma.shopeeKilatParcel.findMany({
      where: { resi: { in: batch } },
      select: { resi: true },
    });
    for (const r of rows) existing.add(normalizeResi(r.resi));
  }
  return existing;
}

function cleanInputRows(rows: KilatPdfRowInput[]) {
  const seen = new Set<string>();
  const clean: KilatPdfRowInput[] = [];
  for (const row of rows) {
    const resi = normalizeResi(row.resi ?? "");
    const skuInduk = (row.skuInduk ?? "").trim();
    const namaVariasi = (row.namaVariasi ?? "").replace(/\s+/g, " ").trim();
    const qty = Math.max(1, Math.trunc(Number(row.qty) || 1));
    if (!resi || !skuInduk || seen.has(resi)) continue;
    seen.add(resi);
    clean.push({
      resi,
      reservationNo: row.reservationNo?.trim().toUpperCase() || null,
      skuInduk,
      namaVariasi,
      qty,
    });
  }
  return clean;
}

export async function previewShopeeKilatPdfRows(rawRows: KilatPdfRowInput[]) {
  const rows = cleanInputRows(rawRows);
  const [indexes, existingResis, activeProducts] = await Promise.all([
    loadShopeeMappingIndexes(),
    findExistingResiSet(rows.map((r) => r.resi)),
    prisma.product.findMany({
      where: { isActive: true },
      select: { id: true, sku: true, name: true },
      orderBy: { sku: "asc" },
    }),
  ]);

  const matched = new Map<string, { sku: string; name: string; itemName: string; qty: number }>();
  const unmatchedSet = new Map<
    string,
    { itemName: string; skuInduk: string; namaVariasi: string; qty: number }
  >();
  let duplicateCount = 0;

  for (const row of rows) {
    if (existingResis.has(row.resi)) {
      duplicateCount++;
      continue;
    }

    const entries = indexes.resolve(row.skuInduk, row.namaVariasi);
    if (entries && entries.length > 0) {
      for (const entry of entries) {
        const actualQty = row.qty * entry.qtyPerOrder;
        const cur = matched.get(entry.productId);
        if (cur) cur.qty += actualQty;
        else {
          matched.set(entry.productId, {
            sku: entry.sku,
            name: entry.name,
            itemName: `${row.skuInduk} - ${row.namaVariasi}`,
            qty: actualQty,
          });
        }
      }
    } else {
      const normKey = normalizeShopeeVariationKey(row.skuInduk, row.namaVariasi);
      const cur = unmatchedSet.get(normKey);
      if (cur) cur.qty += row.qty;
      else {
        unmatchedSet.set(normKey, {
          itemName: `${row.skuInduk} - ${row.namaVariasi}`,
          skuInduk: row.skuInduk,
          namaVariasi: row.namaVariasi,
          qty: row.qty,
        });
      }
    }
  }

  return {
    totalRows: rows.length,
    duplicateCount,
    newCount: rows.length - duplicateCount,
    matched: Array.from(matched.values()).sort((a, b) => b.qty - a.qty),
    unmatched: Array.from(unmatchedSet.values()).sort((a, b) => b.qty - a.qty),
    matchedCount: matched.size,
    unmatchedCount: unmatchedSet.size,
    products: activeProducts,
  };
}

export async function ingestShopeeKilatPdfRows({
  rows: rawRows,
  uploadedById,
}: {
  rows: KilatPdfRowInput[];
  uploadedById: string;
}) {
  const rows = cleanInputRows(rawRows);
  if (rows.length === 0) {
    return { created: 0, duplicates: 0, unmappedCount: 0 };
  }

  const [indexes, existingResis, virtualWarehouse] = await Promise.all([
    loadShopeeMappingIndexes(),
    findExistingResiSet(rows.map((r) => r.resi)),
    ensureShopeeKilatWarehouse(),
  ]);

  const unmappedPairs = new Map<string, { skuInduk: string; namaVariasi: string }>();
  const toCreate: {
    row: KilatPdfRowInput;
    items: { productId: string; quantity: number }[];
  }[] = [];

  let duplicates = 0;

  for (const row of rows) {
    if (existingResis.has(row.resi)) {
      duplicates++;
      continue;
    }

    const entries = indexes.resolve(row.skuInduk, row.namaVariasi);
    if (!entries || entries.length === 0) {
      const key = normalizeShopeeVariationKey(row.skuInduk, row.namaVariasi);
      if (!unmappedPairs.has(key)) {
        unmappedPairs.set(key, { skuInduk: row.skuInduk, namaVariasi: row.namaVariasi });
      }
      continue;
    }

    const qtyByProduct = new Map<string, number>();
    for (const entry of entries) {
      const qty = row.qty * entry.qtyPerOrder;
      qtyByProduct.set(entry.productId, (qtyByProduct.get(entry.productId) ?? 0) + qty);
    }

    toCreate.push({
      row,
      items: Array.from(qtyByProduct.entries()).map(([productId, quantity]) => ({
        productId,
        quantity,
      })),
    });
  }

  if (unmappedPairs.size > 0) {
    await bulkUpsertUnmappedShopeeItems(unmappedPairs.values());
  }

  let created = 0;
  for (const batch of chunkArray(toCreate, 50)) {
    await prisma.$transaction(async (tx) => {
      for (const entry of batch) {
        await tx.shopeeKilatParcel.create({
          data: {
            resi: entry.row.resi,
            reservationNo: entry.row.reservationNo ?? null,
            skuInduk: entry.row.skuInduk,
            namaVariasi: entry.row.namaVariasi,
            rawQty: entry.row.qty,
            virtualWarehouseId: virtualWarehouse.id,
            status: "PENDING_SEND",
            uploadedById,
            items: {
              create: entry.items,
            },
          },
        });
        created++;
      }
    }, { timeout: 30_000, maxWait: 5_000 });
  }

  return {
    created,
    duplicates,
    unmappedCount: unmappedPairs.size,
  };
}
