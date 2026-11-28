import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { canManageMasterData } from "@/lib/roles";
import { paginationMeta, parsePositiveInt } from "@/lib/pagination";
import { prisma } from "@/lib/prisma";
import { groupRowsByOrderedKeys } from "@/lib/mapping-groups";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const CHANNELS = ["scalev", "mengantar", "shopee", "gudang"] as const;
const TABS = ["mapped", "unmapped"] as const;
type Channel = (typeof CHANNELS)[number];
type Tab = (typeof TABS)[number];

type PendingInfo = { rows: number; totalQty: number };

function normalized(value: string) {
  return value.trim().toLocaleLowerCase("id-ID");
}

function isChannel(value: string | null): value is Channel {
  return CHANNELS.includes(value as Channel);
}

function isTab(value: string | null): value is Tab {
  return TABS.includes(value as Tab);
}

async function freshUnmapped(channel: Exclude<Channel, "shopee">, search = "") {
  const rows = await prisma.unmappedItem.findMany({
    where: {
      source: channel,
      ...(channel === "scalev" ? { store: { requireMapping: true } } : {}),
      ...(search ? { itemName: { contains: search, mode: "insensitive" } } : {}),
    },
    orderBy: [{ lastSeen: "desc" }, { itemName: "asc" }],
  });
  if (rows.length === 0) return rows;

  if (channel === "gudang") {
    const mappings = await prisma.gudangMapping.findMany({ select: { gudangSku: true } });
    const mapped = new Set(mappings.map((item) => normalized(item.gudangSku)));
    return rows.filter((item) => !mapped.has(normalized(item.itemName)));
  }

  const mappings = await prisma.scalevMapping.findMany({
    select: { itemName: true, scalevVariantUniqueId: true },
  });
  const mappedNames = new Set(mappings.map((item) => normalized(item.itemName)));
  const mappedVariantIds = new Set(
    mappings
      .map((item) => item.scalevVariantUniqueId?.trim())
      .filter((id): id is string => Boolean(id)),
  );
  return rows.filter((item) => {
    const variantId = item.scalevVariantUniqueId?.trim();
    if (variantId && mappedVariantIds.has(variantId)) return false;
    return !mappedNames.has(normalized(item.itemName));
  });
}

async function freshShopeeUnmapped(search = "") {
  const rows = await prisma.unmappedShopeeItem.findMany({
    where: search
      ? {
          OR: [
            { skuInduk: { contains: search, mode: "insensitive" } },
            { namaVariasi: { contains: search, mode: "insensitive" } },
          ],
        }
      : undefined,
    orderBy: [{ lastSeen: "desc" }, { skuInduk: "asc" }, { namaVariasi: "asc" }],
  });
  if (rows.length === 0) return rows;

  const mappings = await prisma.shopeeMapping.findMany({ select: { skuInduk: true, namaVariasi: true } });
  const mapped = new Set(mappings.map((item) => `${normalized(item.skuInduk)}|${normalized(item.namaVariasi)}`));
  return rows.filter((item) => !mapped.has(`${normalized(item.skuInduk)}|${normalized(item.namaVariasi)}`));
}

async function scalevPending(itemNames: string[]) {
  if (itemNames.length === 0) return {};
  const rows = await prisma.pendingScalevSale.groupBy({
    by: ["itemName"],
    where: { OR: itemNames.map((itemName) => ({ itemName: { equals: itemName, mode: "insensitive" } })) },
    _count: { _all: true },
    _sum: { quantity: true },
  });
  return rows.reduce<Record<string, PendingInfo>>((result, item) => {
    const key = normalized(item.itemName);
    const previous = result[key] ?? { rows: 0, totalQty: 0 };
    result[key] = {
      rows: previous.rows + item._count._all,
      totalQty: previous.totalQty + (item._sum.quantity ?? 0),
    };
    return result;
  }, {});
}

async function shopeePending(items: Array<{ skuInduk: string; namaVariasi: string }>) {
  if (items.length === 0) return {};
  const rows = await prisma.pendingShopeeOrder.groupBy({
    by: ["skuInduk", "namaVariasi"],
    where: {
      OR: items.map((item) => ({
        skuInduk: { equals: item.skuInduk, mode: "insensitive" },
        namaVariasi: { equals: item.namaVariasi, mode: "insensitive" },
      })),
    },
    _count: { _all: true },
    _sum: { quantity: true },
  });
  return rows.reduce<Record<string, PendingInfo>>((result, item) => {
    const key = `${normalized(item.skuInduk)}|${normalized(item.namaVariasi)}`;
    const previous = result[key] ?? { rows: 0, totalQty: 0 };
    result[key] = {
      rows: previous.rows + item._count._all,
      totalQty: previous.totalQty + (item._sum.quantity ?? 0),
    };
    return result;
  }, {});
}

async function mappingSummary() {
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
  ]);

  return {
    products,
    channels: {
      scalev: { mappedRows: scalevRows, mappedGroups: scalevGroupRows.length, unmappedGroups: scalevUnmapped.length },
      mengantar: { mappedRows: scalevRows, mappedGroups: scalevGroupRows.length, unmappedGroups: mengantarUnmapped.length },
      shopee: { mappedRows: shopeeRows, mappedGroups: shopeeGroupRows.length, unmappedGroups: shopeeUnmapped.length },
      gudang: { mappedRows: gudangRows, mappedGroups: gudangRows, unmappedGroups: gudangUnmapped.length },
    },
  };
}

async function mappedScalev(search: string, requestedPage: number, limit: number) {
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

async function mappedShopee(search: string, requestedPage: number, limit: number) {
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

async function mappedGudang(search: string, requestedPage: number, limit: number) {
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

async function unmapped(channel: Channel, search: string, requestedPage: number, limit: number) {
  if (channel === "shopee") {
    const rows = await freshShopeeUnmapped(search);
    const pagination = paginationMeta(requestedPage, limit, rows.length);
    const data = rows.slice(pagination.skip, pagination.skip + pagination.limit);
    const pending = await shopeePending(data.map(({ skuInduk, namaVariasi }) => ({ skuInduk, namaVariasi })));
    return { data, pagination, pending };
  }

  const rows = await freshUnmapped(channel, search);
  const pagination = paginationMeta(requestedPage, limit, rows.length);
  const data = rows.slice(pagination.skip, pagination.skip + pagination.limit);
  const pending = channel === "scalev" || channel === "mengantar"
    ? await scalevPending(data.map((item) => item.itemName))
    : {};
  return { data, pagination, pending };
}

function withoutSkip<T extends { pagination: ReturnType<typeof paginationMeta> }>(result: T) {
  const pagination = {
    page: result.pagination.page,
    limit: result.pagination.limit,
    total: result.pagination.total,
    totalPages: result.pagination.totalPages,
  };
  return { ...result, pagination };
}

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canManageMasterData(access.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    if (searchParams.get("view") === "summary") return NextResponse.json(await mappingSummary());

    const channelParam = searchParams.get("channel");
    const tabParam = searchParams.get("tab");
    if (!isChannel(channelParam) || !isTab(tabParam)) {
      return NextResponse.json({ error: "channel atau tab tidak valid" }, { status: 400 });
    }

    const search = searchParams.get("search")?.trim().slice(0, 100) ?? "";
    const requestedPage = parsePositiveInt(searchParams.get("page"), 1);
    const limit = Math.min(100, parsePositiveInt(searchParams.get("limit"), 50));

    if (tabParam === "unmapped") {
      return NextResponse.json(withoutSkip(await unmapped(channelParam, search, requestedPage, limit)));
    }
    if (channelParam === "shopee") {
      return NextResponse.json(withoutSkip(await mappedShopee(search, requestedPage, limit)));
    }
    if (channelParam === "gudang") {
      return NextResponse.json(withoutSkip(await mappedGudang(search, requestedPage, limit)));
    }
    return NextResponse.json(withoutSkip(await mappedScalev(search, requestedPage, limit)));
  } catch (error) {
    console.error("Mapping read GET error:", error);
    return NextResponse.json({ error: "Gagal mengambil data mapping" }, { status: 503 });
  }
}
