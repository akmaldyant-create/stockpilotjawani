import { paginationMeta } from "@/lib/pagination";
import { prisma } from "@/lib/prisma";
import { groupRowsByOrderedKeys } from "@/lib/mapping-groups";
import {
  classifyUnmappedUrgency,
  normalizeMappingKey,
  sortUnmappedByUrgency,
} from "@/lib/mapping-unmapped";

export const MAPPING_CHANNELS = ["scalev", "mengantar", "shopee", "gudang"] as const;
export const MAPPING_TABS = ["mapped", "unmapped", "ignored"] as const;
export type MappingChannel = (typeof MAPPING_CHANNELS)[number];
export type MappingTab = (typeof MAPPING_TABS)[number];

type PendingInfo = { rows: number; totalQty: number };

async function freshUnmapped(
  channel: Exclude<MappingChannel, "shopee">,
  search = "",
  ignoredOnly = false,
) {
  const rows = await prisma.unmappedItem.findMany({
    where: {
      source: channel,
      ignoredAt: ignoredOnly ? { not: null } : null,
      ...(channel === "scalev" && !ignoredOnly ? { store: { requireMapping: true } } : {}),
      ...(search ? { itemName: { contains: search, mode: "insensitive" } } : {}),
    },
    include: { store: { select: { name: true } } },
    orderBy: ignoredOnly
      ? [{ ignoredAt: "desc" }, { lastSeen: "desc" }]
      : [{ lastSeen: "desc" }, { itemName: "asc" }],
  });
  if (rows.length === 0) return rows;

  if (channel === "gudang") {
    const mappings = await prisma.gudangMapping.findMany({ select: { gudangSku: true } });
    const mapped = new Set(mappings.map((item) => normalizeMappingKey(item.gudangSku)));
    return rows.filter((item) => !mapped.has(normalizeMappingKey(item.itemName)));
  }

  const mappings = await prisma.scalevMapping.findMany({
    select: { itemName: true, scalevVariantUniqueId: true },
  });
  const mappedNames = new Set(mappings.map((item) => normalizeMappingKey(item.itemName)));
  const mappedVariantIds = new Set(
    mappings
      .map((item) => item.scalevVariantUniqueId?.trim())
      .filter((id): id is string => Boolean(id)),
  );
  return rows.filter((item) => {
    const variantId = item.scalevVariantUniqueId?.trim();
    if (variantId && mappedVariantIds.has(variantId)) return false;
    return !mappedNames.has(normalizeMappingKey(item.itemName));
  });
}

async function freshShopeeUnmapped(search = "", ignoredOnly = false) {
  const rows = await prisma.unmappedShopeeItem.findMany({
    where: {
      ignoredAt: ignoredOnly ? { not: null } : null,
      ...(search
        ? {
            OR: [
              { skuInduk: { contains: search, mode: "insensitive" } },
              { namaVariasi: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: ignoredOnly
      ? [{ ignoredAt: "desc" }, { lastSeen: "desc" }]
      : [{ lastSeen: "desc" }, { skuInduk: "asc" }, { namaVariasi: "asc" }],
  });
  if (rows.length === 0) return rows;

  const mappings = await prisma.shopeeMapping.findMany({ select: { skuInduk: true, namaVariasi: true } });
  const mapped = new Set(
    mappings.map((item) => `${normalizeMappingKey(item.skuInduk)}|${normalizeMappingKey(item.namaVariasi)}`),
  );
  return rows.filter(
    (item) => !mapped.has(`${normalizeMappingKey(item.skuInduk)}|${normalizeMappingKey(item.namaVariasi)}`),
  );
}

async function scalevPending(itemNames: string[]) {
  if (itemNames.length === 0) return {};
  const result: Record<string, PendingInfo> = {};
  for (let i = 0; i < itemNames.length; i += 100) {
    const chunk = itemNames.slice(i, i + 100);
    const rows = await prisma.pendingScalevSale.groupBy({
      by: ["itemName"],
      where: { OR: chunk.map((itemName) => ({ itemName: { equals: itemName, mode: "insensitive" } })) },
      _count: { _all: true },
      _sum: { quantity: true },
    });
    for (const item of rows) {
      const key = normalizeMappingKey(item.itemName);
      const previous = result[key] ?? { rows: 0, totalQty: 0 };
      result[key] = {
        rows: previous.rows + item._count._all,
        totalQty: previous.totalQty + (item._sum.quantity ?? 0),
      };
    }
  }
  return result;
}

async function shopeePending(items: Array<{ skuInduk: string; namaVariasi: string }>) {
  if (items.length === 0) return {};
  const result: Record<string, PendingInfo> = {};
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    const rows = await prisma.pendingShopeeOrder.groupBy({
      by: ["skuInduk", "namaVariasi"],
      where: {
        OR: chunk.map((item) => ({
          skuInduk: { equals: item.skuInduk, mode: "insensitive" },
          namaVariasi: { equals: item.namaVariasi, mode: "insensitive" },
        })),
      },
      _count: { _all: true },
      _sum: { quantity: true },
    });
    for (const item of rows) {
      const key = `${normalizeMappingKey(item.skuInduk)}|${normalizeMappingKey(item.namaVariasi)}`;
      const previous = result[key] ?? { rows: 0, totalQty: 0 };
      result[key] = {
        rows: previous.rows + item._count._all,
        totalQty: previous.totalQty + (item._sum.quantity ?? 0),
      };
    }
  }
  return result;
}

export async function mappingSummary() {
  const [
    scalevRows,
    scalevGroupRows,
    shopeeRows,
    shopeeGroupRows,
    gudangRows,
    products,
    scalevUnmapped,
    mengantarUnmapped,
    gudangUnmapped,
    shopeeUnmapped,
    scalevIgnored,
    mengantarIgnored,
    gudangIgnored,
    shopeeIgnored,
  ] = await Promise.all([
    prisma.scalevMapping.count(),
    prisma.scalevMapping.groupBy({ by: ["itemName"] }),
    prisma.shopeeMapping.count(),
    prisma.shopeeMapping.groupBy({ by: ["skuInduk", "namaVariasi"] }),
    prisma.gudangMapping.count(),
    prisma.product.count({ where: { isActive: true } }),
    freshUnmapped("scalev"),
    freshUnmapped("mengantar"),
    freshUnmapped("gudang"),
    freshShopeeUnmapped(),
    freshUnmapped("scalev", "", true),
    freshUnmapped("mengantar", "", true),
    freshUnmapped("gudang", "", true),
    freshShopeeUnmapped("", true),
  ]);

  return {
    products,
    channels: {
      scalev: {
        mappedRows: scalevRows,
        mappedGroups: scalevGroupRows.length,
        unmappedGroups: scalevUnmapped.length,
        ignoredGroups: scalevIgnored.length,
      },
      mengantar: {
        mappedRows: scalevRows,
        mappedGroups: scalevGroupRows.length,
        unmappedGroups: mengantarUnmapped.length,
        ignoredGroups: mengantarIgnored.length,
      },
      shopee: {
        mappedRows: shopeeRows,
        mappedGroups: shopeeGroupRows.length,
        unmappedGroups: shopeeUnmapped.length,
        ignoredGroups: shopeeIgnored.length,
      },
      gudang: {
        mappedRows: gudangRows,
        mappedGroups: gudangRows,
        unmappedGroups: gudangUnmapped.length,
        ignoredGroups: gudangIgnored.length,
      },
    },
  };
}

export async function mappedScalev(search: string, requestedPage: number, limit: number) {
  const keys = await prisma.scalevMapping.findMany({
    where: search
      ? {
          OR: [
            { itemName: { contains: search, mode: "insensitive" } },
            { scalevVariantUniqueId: { contains: search, mode: "insensitive" } },
            { product: { is: { sku: { contains: search, mode: "insensitive" } } } },
            { product: { is: { name: { contains: search, mode: "insensitive" } } } },
          ],
        }
      : undefined,
    distinct: ["itemName"],
    select: { itemName: true },
    orderBy: { itemName: "asc" },
  });
  const pagination = paginationMeta(requestedPage, limit, keys.length);
  const pageKeys = keys.slice(pagination.skip, pagination.skip + pagination.limit).map((item) => item.itemName);
  const mappings = pageKeys.length
    ? await prisma.scalevMapping.findMany({
        where: { itemName: { in: pageKeys } },
        include: { product: { select: { sku: true, name: true } } },
        orderBy: [{ itemName: "asc" }, { product: { sku: "asc" } }],
      })
    : [];
  return {
    data: groupRowsByOrderedKeys(pageKeys, mappings, (mapping) => mapping.itemName)
      .map((group) => ({ key: group.key, itemName: group.key, mappings: group.rows })),
    pagination,
    totalRows: await prisma.scalevMapping.count(),
  };
}

export async function mappedShopee(search: string, requestedPage: number, limit: number) {
  const keys = await prisma.shopeeMapping.findMany({
    where: search
      ? {
          OR: [
            { skuInduk: { contains: search, mode: "insensitive" } },
            { namaVariasi: { contains: search, mode: "insensitive" } },
            { product: { is: { sku: { contains: search, mode: "insensitive" } } } },
            { product: { is: { name: { contains: search, mode: "insensitive" } } } },
          ],
        }
      : undefined,
    distinct: ["skuInduk", "namaVariasi"],
    select: { skuInduk: true, namaVariasi: true },
    orderBy: [{ skuInduk: "asc" }, { namaVariasi: "asc" }],
  });
  const pagination = paginationMeta(requestedPage, limit, keys.length);
  const pageKeys = keys.slice(pagination.skip, pagination.skip + pagination.limit);
  const mappings = pageKeys.length
    ? await prisma.shopeeMapping.findMany({
        where: { OR: pageKeys.map(({ skuInduk, namaVariasi }) => ({ skuInduk, namaVariasi })) },
        include: {
          product: { select: { sku: true, name: true } },
          warehouse: { select: { id: true, name: true } },
        },
        orderBy: [{ skuInduk: "asc" }, { namaVariasi: "asc" }, { product: { sku: "asc" } }],
      })
    : [];
  const keyOf = (item: { skuInduk: string; namaVariasi: string }) => `${item.skuInduk}|${item.namaVariasi}`;
  const orderedKeys = pageKeys.map(keyOf);
  return {
    data: groupRowsByOrderedKeys(orderedKeys, mappings, keyOf).map((group) => {
      const item = pageKeys[orderedKeys.indexOf(group.key)];
      return { key: group.key, ...item, mappings: group.rows };
    }),
    pagination,
    totalRows: await prisma.shopeeMapping.count(),
    referenceData: {
      warehouses: await prisma.warehouse.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    },
  };
}

export async function mappedGudang(search: string, requestedPage: number, limit: number) {
  const where = search
    ? {
        OR: [
          { gudangSku: { contains: search, mode: "insensitive" as const } },
          { product: { is: { sku: { contains: search, mode: "insensitive" as const } } } },
          { product: { is: { name: { contains: search, mode: "insensitive" as const } } } },
        ],
      }
    : undefined;
  const total = await prisma.gudangMapping.count({ where });
  const pagination = paginationMeta(requestedPage, limit, total);
  const mappings = await prisma.gudangMapping.findMany({
    where,
    include: { product: { select: { sku: true, name: true } } },
    orderBy: { gudangSku: "asc" },
    skip: pagination.skip,
    take: pagination.limit,
  });
  return {
    data: mappings.map((mapping) => ({ key: mapping.gudangSku, gudangSku: mapping.gudangSku, mappings: [mapping] })),
    pagination,
    totalRows: total,
  };
}

export async function unmappedOrIgnored(
  channel: MappingChannel,
  search: string,
  requestedPage: number,
  limit: number,
  ignoredOnly: boolean,
) {
  if (channel === "shopee") {
    const [rows, warehouses] = await Promise.all([
      freshShopeeUnmapped(search, ignoredOnly),
      prisma.warehouse.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    const pending = ignoredOnly
      ? {}
      : await shopeePending(rows.map(({ skuInduk, namaVariasi }) => ({ skuInduk, namaVariasi })));
    const enriched = rows.map((row) => {
      const pKey = `${normalizeMappingKey(row.skuInduk)}|${normalizeMappingKey(row.namaVariasi)}`;
      const pendingRows = pending[pKey]?.rows ?? 0;
      const urgency = classifyUnmappedUrgency({
        itemName: `${row.skuInduk} ${row.namaVariasi}`.trim(),
        lastSeen: row.lastSeen,
        pendingRows,
      });
      return { ...row, urgency, pendingRows, sortLabel: `${row.skuInduk} ${row.namaVariasi}` };
    });
    const ordered = ignoredOnly ? enriched : sortUnmappedByUrgency(enriched);
    const pagination = paginationMeta(requestedPage, limit, ordered.length);
    const data = ordered.slice(pagination.skip, pagination.skip + pagination.limit);
    return { data, pagination, pending, referenceData: { warehouses } };
  }

  const rows = await freshUnmapped(channel, search, ignoredOnly);
  const pending = !ignoredOnly && (channel === "scalev" || channel === "mengantar")
    ? await scalevPending(rows.map((item) => item.itemName))
    : {};
  const enriched = rows.map((row) => {
    const pendingRows = pending[normalizeMappingKey(row.itemName)]?.rows ?? 0;
    const urgency = classifyUnmappedUrgency({
      itemName: row.itemName,
      lastSeen: row.lastSeen,
      pendingRows,
    });
    return {
      ...row,
      storeName: row.store?.name ?? null,
      urgency,
      pendingRows,
      sortLabel: row.itemName,
    };
  });
  const ordered = ignoredOnly ? enriched : sortUnmappedByUrgency(enriched);
  const pagination = paginationMeta(requestedPage, limit, ordered.length);
  const data = ordered.slice(pagination.skip, pagination.skip + pagination.limit);
  return { data, pagination, pending };
}
