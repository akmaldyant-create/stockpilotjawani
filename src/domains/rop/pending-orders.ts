import { prisma } from "@/lib/prisma";

export interface PendingOrderLineItem {
  name: string;
  qty: number;
}

export interface PendingInputOrderRow {
  lineItems: unknown;
  goodsDesc: string | null;
  quantity: number | null;
  resi: string | null;
}

export interface PendingOutboundSum {
  productId: string;
  quantity: number;
}

export interface ScalevMappingItem {
  itemName: string;
  productId: string;
  qtyPerOrder: number;
}

const ACTIVE_PENDING_BUCKETS = [
  "stok_kurang",
  "ready",
  "sending",
  "send_uncertain",
] as const;
const RESI_LOOKUP_CHUNK_SIZE = 500;
const SCALEV_MAPPING_CHUNK_SIZE = 500;

/**
 * Resolve item penjualan per baris dari kolom `lineItems` JSON atau fallback ke `goodsDesc`
 * bila hanya berisi 1 nama barang. Mengabaikan deskripsi gabungan multi-koma tanpa `lineItems`.
 */
export function resolveOrderLineItems(row: {
  lineItems: unknown;
  goodsDesc: string | null;
  quantity: number | null;
}): PendingOrderLineItem[] {
  if (Array.isArray(row.lineItems) && row.lineItems.length > 0) {
    const parsed: PendingOrderLineItem[] = [];
    for (const raw of row.lineItems as unknown[]) {
      if (raw && typeof raw === "object" && "name" in raw && "qty" in raw) {
        const name = String((raw as { name: unknown }).name ?? "").trim();
        const qty = Number((raw as { qty: unknown }).qty) || 0;
        if (name && qty > 0) parsed.push({ name, qty });
      }
    }
    if (parsed.length > 0) return parsed;
  }

  const names = (row.goodsDesc ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (names.length === 1) {
    return [{ name: names[0], qty: Math.max(1, row.quantity ?? 1) }];
  }
  return [];
}

/**
 * Gabungkan total qty order yang belum memotong `Inventory` fisik per `productId`:
 * 1) `OutboundOrder` berstatus `PENDING` (sudah jadi resi, menunggu Scan Packing), dan
 * 2) Antrian `InputMengantarOrder` aktif yang belum terkirim, dengan deduplikasi berdasarkan `resi`.
 */
export function aggregatePendingOrdersByProduct(params: {
  outboundPendingSums: PendingOutboundSum[];
  outboundPendingResis: Iterable<string>;
  inputOrders: PendingInputOrderRow[];
  scalevMappings: ScalevMappingItem[];
}): Map<string, number> {
  const result = new Map<string, number>();

  for (const row of params.outboundPendingSums) {
    if (!Number.isFinite(row.quantity) || row.quantity <= 0) continue;
    result.set(row.productId, (result.get(row.productId) ?? 0) + row.quantity);
  }

  if (params.inputOrders.length === 0 || params.scalevMappings.length === 0) {
    return result;
  }

  const pendingResis = new Set<string>();
  for (const resi of params.outboundPendingResis) {
    const trimmed = resi.trim();
    if (trimmed) pendingResis.add(trimmed);
  }

  const mappingsByName = new Map<string, { productId: string; qtyPerOrder: number }[]>();
  for (const mapping of params.scalevMappings) {
    const key = mapping.itemName.trim().toLowerCase();
    if (!key) continue;
    const list = mappingsByName.get(key) ?? [];
    list.push({
      productId: mapping.productId,
      qtyPerOrder: Math.max(1, mapping.qtyPerOrder),
    });
    mappingsByName.set(key, list);
  }

  for (const order of params.inputOrders) {
    const resi = order.resi?.trim();
    if (resi && pendingResis.has(resi)) continue;

    const lineItems = resolveOrderLineItems(order);
    for (const line of lineItems) {
      const mapped = mappingsByName.get(line.name.trim().toLowerCase());
      if (!mapped) continue;
      for (const target of mapped) {
        const addQty = line.qty * target.qtyPerOrder;
        if (addQty > 0) {
          result.set(target.productId, (result.get(target.productId) ?? 0) + addQty);
        }
      }
    }
  }

  return result;
}

/**
 * Muat kebutuhan pending order per `productId` dengan query datar agar aman di Cloudflare Workers.
 */
export async function loadPendingOrderQtyByProduct(): Promise<Map<string, number>> {
  const [outboundSums, latestRun] = await Promise.all([
    prisma.outboundOrderItem.groupBy({
      by: ["productId"],
      where: { outboundOrder: { status: "PENDING" } },
      _sum: { quantity: true },
    }),
    prisma.inputMengantarRun.findFirst({
      orderBy: { startedAt: "desc" },
      select: { id: true },
    }),
  ]);

  const outboundPendingSums: PendingOutboundSum[] = outboundSums.map((row) => ({
    productId: row.productId,
    quantity: row._sum.quantity ?? 0,
  }));

  if (!latestRun) {
    return aggregatePendingOrdersByProduct({
      outboundPendingSums,
      outboundPendingResis: [],
      inputOrders: [],
      scalevMappings: [],
    });
  }

  const inputOrders = await prisma.inputMengantarOrder.findMany({
    where: {
      runId: latestRun.id,
      bucket: { in: [...ACTIVE_PENDING_BUCKETS] },
    },
    select: {
      lineItems: true,
      goodsDesc: true,
      quantity: true,
      resi: true,
    },
  });

  if (inputOrders.length === 0) {
    return aggregatePendingOrdersByProduct({
      outboundPendingSums,
      outboundPendingResis: [],
      inputOrders: [],
      scalevMappings: [],
    });
  }

  const itemNames = [
    ...new Set(
      inputOrders.flatMap((order) =>
        resolveOrderLineItems(order)
          .map((line) => line.name.trim().toLowerCase())
          .filter(Boolean),
      ),
    ),
  ];

  if (itemNames.length === 0) {
    return aggregatePendingOrdersByProduct({
      outboundPendingSums,
      outboundPendingResis: [],
      inputOrders: [],
      scalevMappings: [],
    });
  }

  // Deduplikasi terhadap SEMUA OutboundOrder ber-resi sama (PENDING, PACKED, maupun SHIPPED)
  // agar order yang sudah di-Scan Packing tidak terpotong ganda sebelum sync InputMengantar berikutnya.
  const inputResis = [
    ...new Set(
      inputOrders
        .map((o) => o.resi?.trim() ?? "")
        .filter(Boolean),
    ),
  ];

  const [scalevMappings, outboundResis] = await Promise.all([
    (async () => {
      const matched: ScalevMappingItem[] = [];
      for (let i = 0; i < itemNames.length; i += SCALEV_MAPPING_CHUNK_SIZE) {
        const chunk = itemNames.slice(i, i + SCALEV_MAPPING_CHUNK_SIZE);
        const rows = await prisma.$queryRaw<ScalevMappingItem[]>`
          SELECT "itemName", "productId", "qtyPerOrder"
          FROM "ScalevMapping"
          WHERE lower(btrim("itemName")) = ANY(${chunk}::text[])
        `;
        matched.push(...rows);
      }
      return matched;
    })(),
    (async () => {
      const found: string[] = [];
      for (let i = 0; i < inputResis.length; i += RESI_LOOKUP_CHUNK_SIZE) {
        const slice = inputResis.slice(i, i + RESI_LOOKUP_CHUNK_SIZE);
        const rows = await prisma.outboundOrder.findMany({
          where: { resi: { in: slice } },
          select: { resi: true },
        });
        for (const row of rows) {
          if (row.resi) found.push(row.resi);
        }
      }
      return found;
    })(),
  ]);

  return aggregatePendingOrdersByProduct({
    outboundPendingSums,
    outboundPendingResis: outboundResis,
    inputOrders,
    scalevMappings,
  });
}
