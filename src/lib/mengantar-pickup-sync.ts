import type { PrismaClient } from "@prisma/client";
import { prisma as realPrisma } from "@/lib/prisma";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";
import { processOutflowOrOutbound as realProcessOutflow } from "@/lib/upload-helpers";
import { bulkUpsertUnmappedItems as realSaveUnmapped } from "@/lib/bulk-unmapped";

export const MENGANTAR_PICKUP_MAX_PAGES = 200;
export const MENGANTAR_PICKUP_PAGE_SIZE = 50;

// --- parsers (duplicated from upload/mengantar/route.ts for isolation) ---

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

// --- Mengantar API types ---

export interface MengantarOrder {
  _id: string;
  ORDER_ID: string;
  cnote_no: string;
  GOODS_DESC: string;
  SHIPPER_NAME: string;
  createdAt: string;
}

interface MengantarResponse {
  success: boolean;
  data: MengantarOrder[];
}

export async function fetchMengantarPickupPage(baseUrl: string, apiKey: string, page: number, startDate: Date, endDate: Date): Promise<MengantarOrder[]> {
  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("category", "pending_pickup");
  url.searchParams.set("page", String(page));
  url.searchParams.set("size", String(MENGANTAR_PICKUP_PAGE_SIZE));
  url.searchParams.set("dateRange", JSON.stringify({
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  }));
  const res = await fetch(url.toString(), { method: "GET", cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Mengantar API ${res.status}: ${await res.text().catch(() => "")}`);
  }
  const json = await res.json() as MengantarResponse;
  if (!json.success) throw new Error("Mengantar API returned success=false");
  return json.data ?? [];
}

/**
 * Core sync logic. Tarik pending_pickup 30 hari terakhir dari Mengantar, sinkronkan
 * ke PENDING OutboundOrder. Dipanggil oleh GET (cron) dan POST (manual trigger UI).
 * - Upsert hasil API
 * - Hapus PENDING mengantar lama yang TIDAK ada di hasil API (scoped 30 hari, aman dari API error via early-throw)
 */
export type MengantarPickupStats = {
  fetched: number;
  upserted: number;
  deleted: number;
  skippedNoResi: number;
  skippedNoWarehouse: number;
  skippedNoMapping: number;
  unmappedItems: string[];
  ordersProcessed: number;
  ordersTotal: number | null;
};

export type MengantarPickupPorts = {
  prisma?: PrismaClient;
  fetchPage?: (page: number, startDate: Date, endDate: Date) => Promise<MengantarOrder[]>;
  saveUnmapped?: typeof realSaveUnmapped;
  processOutflow?: typeof realProcessOutflow;
  now?: Date;
  onProgress?: (progress: { ordersProcessed: number; ordersTotal: number | null }) => Promise<void> | void;
};

export async function syncMengantarPickup(ports: MengantarPickupPorts = {}): Promise<MengantarPickupStats> {
    const prisma = ports.prisma ?? realPrisma;
    const bulkUpsertUnmappedItems = ports.saveUnmapped ?? realSaveUnmapped;
    const processOutflowOrOutbound = ports.processOutflow ?? realProcessOutflow;
    const apiKey = process.env.MENGANTAR_API_KEY;
    const baseUrl = process.env.MENGANTAR_BASE_URL;
    if (!ports.fetchPage && (!apiKey || !baseUrl)) {
      throw new Error("Mengantar API key/base URL belum di-set di env");
    }

    const now = ports.now ?? new Date();
    const endDate = new Date(now);
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() - 30);

    // 1. Fetch semua halaman pending_pickup
    // Catatan: Mengantar API kasih count variable per page (bukan selalu 50),
    // jadi stop cuma kalau response kosong, bukan length < 50
    const allOrders: MengantarOrder[] = [];
    const fetchPage = ports.fetchPage
      ?? ((page: number, from: Date, to: Date) => fetchMengantarPickupPage(baseUrl!, apiKey!, page, from, to));
    for (let page = 1; page <= MENGANTAR_PICKUP_MAX_PAGES; page++) {
      const pageData = await fetchPage(page, startDate, endDate);
      if (pageData.length === 0) break;
      allOrders.push(...pageData);
      if (ports.onProgress) {
        await ports.onProgress({ ordersProcessed: allOrders.length, ordersTotal: null });
      }
    }

    // 2. Load mappings & warehouses
    const savedMappings = await prisma.scalevMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    });
    const mappingLookup = new Map<string, { id: string; sku: string; qtyPerOrder: number }[]>();
    for (const m of savedMappings) {
      const key = m.itemName.toLowerCase().trim();
      const entry = { id: m.product.id, sku: m.product.sku, qtyPerOrder: m.qtyPerOrder };
      const existing = mappingLookup.get(key);
      if (existing) existing.push(entry);
      else mappingLookup.set(key, [entry]);
    }
    const warehouses = await prisma.warehouse.findMany({ where: { isActive: true } });
    const warehouseByName = new Map(warehouses.map((w) => [w.name, w.id]));

    // 3. Build outboundMap dari hasil API
    const outboundMap = new Map<string, {
      resi: string; warehouseId: string; orderDate: Date; rawItemName: string;
      items: { productId: string; quantity: number }[];
    }>();
    const stats = {
      fetched: allOrders.length,
      upserted: 0,
      deleted: 0,
      skippedNoResi: 0,
      skippedNoWarehouse: 0,
      skippedNoMapping: 0,
      unmappedItems: [] as string[],
      ordersProcessed: 0,
      ordersTotal: allOrders.length,
    };
    if (ports.onProgress) await ports.onProgress({ ordersProcessed: 0, ordersTotal: stats.ordersTotal });
    const unmappedNames = new Set<string>();

    for (const order of allOrders) {
      stats.ordersProcessed += 1;
      if (ports.onProgress && (stats.ordersProcessed % 25 === 0 || stats.ordersProcessed === stats.ordersTotal)) {
        await ports.onProgress({ ordersProcessed: stats.ordersProcessed, ordersTotal: stats.ordersTotal });
      }
      const resi = (order.cnote_no ?? "").replace(/^'/, "").trim();
      if (!resi) { stats.skippedNoResi++; continue; }

      const warehouseName = parseOriginToWarehouse(order.SHIPPER_NAME ?? "");
      const warehouseId = warehouseName ? warehouseByName.get(warehouseName) : null;
      if (!warehouseId) { stats.skippedNoWarehouse++; continue; }

      const goodsDesc = (order.GOODS_DESC ?? "").trim();
      if (!goodsDesc) { stats.skippedNoMapping++; continue; }
      const parsedProducts = parseGoodsDescription(goodsDesc);
      if (parsedProducts.length === 0) { stats.skippedNoMapping++; continue; }

      const orderDate = new Date(order.createdAt);
      const normalized = new Date(orderDate.getFullYear(), orderDate.getMonth(), orderDate.getDate());

      let matchedAny = false;
      for (const { name: productName, qty } of parsedProducts) {
        if (!productName) continue;
        const products = mappingLookup.get(productName.toLowerCase().trim());
        if (!products) {
          if (!unmappedNames.has(productName)) {
            unmappedNames.add(productName);
            stats.unmappedItems.push(productName);
          }
          continue;
        }
        matchedAny = true;
        for (const product of products) {
          const actualQty = qty * product.qtyPerOrder;
          const existing = outboundMap.get(resi);
          if (existing) {
            const existingItem = existing.items.find((i) => i.productId === product.id);
            if (existingItem) existingItem.quantity += actualQty;
            else existing.items.push({ productId: product.id, quantity: actualQty });
          } else {
            outboundMap.set(resi, {
              resi, warehouseId, orderDate: normalized, rawItemName: goodsDesc,
              items: [{ productId: product.id, quantity: actualQty }],
            });
          }
        }
      }
      if (!matchedAny) stats.skippedNoMapping++;
    }

    // 4. Save unmapped items (bulk — 3 queries instead of N)
    await bulkUpsertUnmappedItems(unmappedNames, "mengantar");

    // 5. Delete-by-diff: hapus PENDING mengantar (30 hari scope) yang TIDAK ada di hasil API
    const apiResiSet = new Set(outboundMap.keys());
    const existingPending = await prisma.outboundOrder.findMany({
      where: {
        channel: "mengantar",
        status: "PENDING",
        orderDate: { gte: startDate },
      },
      select: { id: true, resi: true },
    });
    const toDelete = existingPending.filter((o) => !apiResiSet.has(o.resi));
    if (toDelete.length > 0) {
      await prisma.outboundOrder.deleteMany({
        where: { id: { in: toDelete.map((o) => o.id) } },
      });
      stats.deleted = toDelete.length;
    }

    // 6. Upsert via existing helper (dedupe via resi unique)
    const outflowResult = await processOutflowOrOutbound({
      pendingScan: true,
      channel: "mengantar",
      outboundMap,
      outflowMap: new Map(),
    });
    stats.upserted = outflowResult.pendingCreated;

    return stats;
}
