import { prisma } from "@/lib/prisma";
import { mergeOutboundWarehouse } from "@/lib/packing-scan-warehouse";
import { recordOutflow } from "@/lib/stock-mutation";

/**
 * Reverse existing outflow mutations in a date range.
 * Restores inventory quantities and zeroes out StockMutation.outQty.
 *
 * Used by: scalev, shopee, mengantar upload routes.
 */
export async function reverseOutflowsInRange(from: Date, to: Date) {
  const toEnd = new Date(to);
  toEnd.setHours(23, 59, 59, 999);

  const existingMutations = await prisma.stockMutation.findMany({
    where: { date: { gte: from, lte: toEnd }, outQty: { gt: 0 } },
  });

  // Reverse per chunk biar atomic per batch (kalau fail di tengah, partial commit
  // sudah ada untuk batch sebelumnya — tradeoff antara atomicity total vs timeout risk).
  const CHUNK = 50;
  for (let i = 0; i < existingMutations.length; i += CHUNK) {
    const chunk = existingMutations.slice(i, i + CHUNK);
    await prisma.$transaction(
      chunk.flatMap((mut) => [
        prisma.inventory.upsert({
          where: { productId_warehouseId: { productId: mut.productId, warehouseId: mut.warehouseId } },
          create: { productId: mut.productId, warehouseId: mut.warehouseId, quantity: mut.outQty },
          update: { quantity: { increment: mut.outQty } },
        }),
        prisma.stockMutation.update({
          where: { id: mut.id },
          data: { outQty: 0 },
        }),
      ])
    );
  }
}

/**
 * Upsert daily sales records for a given channel.
 *
 * Used by: scalev, shopee upload routes.
 *
 * @returns Number of sales records processed.
 */
/**
 * Flush parking-lot Scalev sales rows to DailySales for items that just got mapped.
 *
 * Called when a new ScalevMapping is created. Looks up all PendingScalevSale rows
 * with matching scalevVariantUniqueId (preferred) or itemName (case-insensitive trim),
 * processes each through the same mapping (1 item → N products with their own
 * qtyPerOrder), upserts to DailySales, then deletes the pending rows in a transaction.
 *
 * Idempotent guarantee: pending rows are deleted in the same transaction as the
 * DailySales writes — partial failure rolls back, so re-running the flush won't
 * double-count.
 *
 * Returns: number of pending rows successfully flushed (NOT number of DailySales
 * upserts, since 1 pending row × N mappings → N upserts but 1 row consumed).
 */
export async function flushPendingScalevSalesForItem(
  itemName: string,
  scalevVariantUniqueId?: string | null,
): Promise<number> {
  const key = itemName.toLowerCase().trim();
  const variantId = scalevVariantUniqueId?.trim() || null;

  // Fetch all mapping destinations for this item (1 → N supports bundles)
  const mappings = await prisma.scalevMapping.findMany({
    where: {
      OR: [
        { itemName: { equals: itemName, mode: "insensitive" } },
        ...(variantId ? [{ scalevVariantUniqueId: variantId }] : []),
      ],
    },
    select: { productId: true, qtyPerOrder: true },
  });
  if (mappings.length === 0) return 0;

  // Fetch pending rows matching variant id and/or itemName (any source: scalev or mengantar)
  const pendingAll = await prisma.pendingScalevSale.findMany({
    orderBy: { orderDate: "asc" },
  });
  const pending = pendingAll.filter((p) => {
    if (variantId && p.scalevVariantUniqueId === variantId) return true;
    return p.itemName.toLowerCase().trim() === key;
  });
  if (pending.length === 0) return 0;

  // Aggregate by (productId, date) to minimize upsert calls.
  // Use the same dedup pattern as the upload routes.
  const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();
  for (const row of pending) {
    const normalized = new Date(
      row.orderDate.getFullYear(),
      row.orderDate.getMonth(),
      row.orderDate.getDate()
    );
    for (const m of mappings) {
      const actualQty = row.quantity * m.qtyPerOrder;
      const k = `${m.productId}_${normalized.toISOString()}`;
      const existing = salesMap.get(k);
      if (existing) existing.qty += actualQty;
      else salesMap.set(k, { productId: m.productId, date: normalized, qty: actualQty });
    }
  }

  // Build transaction operations: upsert each (productId, date) + delete pending rows.
  const ops = [];
  for (const sale of salesMap.values()) {
    ops.push(
      prisma.dailySales.upsert({
        where: {
          productId_date_channel: {
            productId: sale.productId,
            date: sale.date,
            channel: "scalev",
          },
        },
        create: {
          productId: sale.productId,
          date: sale.date,
          channel: "scalev",
          quantity: sale.qty,
        },
        update: { quantity: { increment: sale.qty } },
      })
    );
  }
  ops.push(
    prisma.pendingScalevSale.deleteMany({
      where: { id: { in: pending.map((p) => p.id) } },
    })
  );

  await prisma.$transaction(ops);
  return pending.length;
}

/**
 * Flush parking-lot Shopee rows to DailySales + OutboundOrder for items that just got mapped.
 *
 * Called when a new ShopeeMapping is created. Looks up all PendingShopeeOrder rows
 * with matching skuInduk+namaVariasi, processes each through the mapping
 * (1 pair can map to N products with their own qtyPerOrder + warehouseId),
 * upserts DailySales, creates OutboundOrders (pending scan), then deletes
 * the pending rows in a transaction.
 *
 * Returns: number of pending rows successfully flushed.
 */
export async function flushPendingShopeeOrdersForItem(skuInduk: string, namaVariasi: string): Promise<number> {
  const keyS = skuInduk.toLowerCase().trim();
  const keyV = namaVariasi.toLowerCase().trim();

  // Fetch all mapping destinations for this pair
  const mappings = await prisma.shopeeMapping.findMany({
    where: { skuInduk: { equals: skuInduk, mode: "insensitive" }, namaVariasi: { equals: namaVariasi, mode: "insensitive" } },
    select: { productId: true, qtyPerOrder: true, warehouseId: true },
  });
  if (mappings.length === 0) return 0;

  // Fetch all pending rows with matching skuInduk+namaVariasi
  const pendingAll = await prisma.pendingShopeeOrder.findMany();
  const pending = pendingAll.filter(
    (p) => p.skuInduk.toLowerCase().trim() === keyS && p.namaVariasi.toLowerCase().trim() === keyV
  );
  if (pending.length === 0) return 0;

  // Statuses that qualify for outbound order (pending scan)
  const PENDING_SCAN_STATUSES = new Set(["perlu dikirim"]);

  // Aggregate sales by (productId, date)
  const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();
  // Collect outbound orders by resi
  const outboundMap = new Map<string, {
    resi: string; warehouseId: string | null; orderDate: Date; rawItemName: string;
    items: { productId: string; quantity: number }[];
  }>();

  for (const row of pending) {
    const normalizedDate = new Date(
      row.orderDate.getFullYear(), row.orderDate.getMonth(), row.orderDate.getDate()
    );

    const rowMode = row.mode ?? "both";

    for (const m of mappings) {
      const actualQty = row.quantity * m.qtyPerOrder;

      // Sales → DailySales (only if mode = "sales" or "both")
      if (rowMode === "sales" || rowMode === "both") {
        const salesKey = `${m.productId}_${normalizedDate.toISOString()}`;
        const existingSale = salesMap.get(salesKey);
        if (existingSale) existingSale.qty += actualQty;
        else salesMap.set(salesKey, { productId: m.productId, date: normalizedDate, qty: actualQty });
      }

      // Antrian scan boleh tanpa gudang. Gudang dikunci saat resi discan.
      const statusLower = row.status.toLowerCase().trim();
      if ((rowMode === "outflow" || rowMode === "both") && PENDING_SCAN_STATUSES.has(statusLower) && row.resi) {
        const shippedStr = row.waktuPengiriman ?? "";
        const shippedDate = shippedStr ? new Date(shippedStr.split(" ")[0]) : normalizedDate;
        const normalizedShipped = new Date(shippedDate.getFullYear(), shippedDate.getMonth(), shippedDate.getDate());

        const existing = outboundMap.get(row.resi);
        if (existing) {
          const existingItem = existing.items.find((i) => i.productId === m.productId);
          if (existingItem) existingItem.quantity += actualQty;
          else existing.items.push({ productId: m.productId, quantity: actualQty });
          existing.warehouseId = mergeOutboundWarehouse(existing.warehouseId, m.warehouseId);
        } else {
          outboundMap.set(row.resi, {
            resi: row.resi,
            warehouseId: m.warehouseId,
            orderDate: normalizedShipped,
            rawItemName: `${skuInduk} - ${namaVariasi}`,
            items: [{ productId: m.productId, quantity: actualQty }],
          });
        }
      }
    }
  }

  // Build transaction: upsert DailySales + delete pending rows
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ops: any[] = [];

  for (const sale of salesMap.values()) {
    ops.push(
      prisma.dailySales.upsert({
        where: { productId_date_channel: { productId: sale.productId, date: sale.date, channel: "shopee" } },
        create: { productId: sale.productId, date: sale.date, channel: "shopee", quantity: sale.qty },
        update: { quantity: { increment: sale.qty } },
      })
    );
  }

  // OutboundOrders can't be in the same $transaction array because we need to check
  // existing resis first. Process them outside the transaction.
  const pendingIds = pending.map((p) => p.id);
  ops.push(prisma.pendingShopeeOrder.deleteMany({ where: { id: { in: pendingIds } } }));

  await prisma.$transaction(ops);

  // Create OutboundOrders (skip if resi already exists)
  if (outboundMap.size > 0) {
    const existingResis = new Set(
      (await prisma.outboundOrder.findMany({
        where: { resi: { in: [...outboundMap.keys()] } },
        select: { resi: true },
      })).map((o) => o.resi)
    );
    for (const order of outboundMap.values()) {
      if (existingResis.has(order.resi)) continue;
      await prisma.outboundOrder.create({
        data: {
          resi: order.resi,
          channel: "shopee",
          warehouseId: order.warehouseId,
          orderDate: order.orderDate,
          rawItemName: order.rawItemName,
          items: { create: order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) },
        },
      });
    }
  }

  return pending.length;
}

export async function upsertDailySales(
  salesMap: Map<string, { productId: string; date: Date; qty: number }>,
  channel: string,
): Promise<number> {
  const sales = [...salesMap.values()];

  // Chunked transactions: per CHUNK sales jadi 1 atomic batch.
  // Atomic per chunk (bukan total) — kompromi antara safety dan timeout untuk
  // upload besar (ribuan rows).
  const CHUNK = 100;
  for (let i = 0; i < sales.length; i += CHUNK) {
    const chunk = sales.slice(i, i + CHUNK);
    await prisma.$transaction(
      chunk.map((sale) =>
        prisma.dailySales.upsert({
          where: {
            productId_date_channel: { productId: sale.productId, date: sale.date, channel },
          },
          create: {
            productId: sale.productId,
            date: sale.date,
            channel,
            quantity: sale.qty,
          },
          update: {
            quantity: { increment: sale.qty },
          },
        })
      )
    );
  }
  return sales.length;
}

export interface OutboundOrderEntry {
  resi: string;
  warehouseId: string | null;
  orderDate: Date;
  rawItemName: string;
  items: { productId: string; quantity: number }[];
}

/**
 * Create OutboundOrder records for pending-scan mode, or record direct outflows.
 *
 * Used by: scalev, shopee, mengantar upload routes.
 *
 * @returns { pendingCreated, pendingSkipped, outflowProcessed }
 */
export async function processOutflowOrOutbound(opts: {
  pendingScan: boolean | undefined;
  channel: string;
  outboundMap: Map<string, OutboundOrderEntry>;
  outflowMap: Map<string, { productId: string; warehouseId: string; date: Date; qty: number }>;
}): Promise<{ pendingCreated: number; pendingSkipped: number; outflowProcessed: number }> {
  const { pendingScan, channel, outboundMap, outflowMap } = opts;

  let pendingCreated = 0;
  let pendingSkipped = 0;
  let outflowProcessed = 0;

  if (pendingScan && outboundMap.size > 0) {
    const existingResis = new Set(
      (await prisma.outboundOrder.findMany({
        where: { resi: { in: [...outboundMap.keys()] } },
        select: { resi: true },
      })).map((o) => o.resi)
    );
    const toCreate = [...outboundMap.values()].filter((o) => {
      if (existingResis.has(o.resi)) { pendingSkipped++; return false; }
      return true;
    });

    // Chunked transactions: per CHUNK orders jadi 1 atomic batch (parallel within chunk).
    const CHUNK = 25;
    for (let i = 0; i < toCreate.length; i += CHUNK) {
      const chunk = toCreate.slice(i, i + CHUNK);
      await prisma.$transaction(
        chunk.map((order) =>
          prisma.outboundOrder.create({
            data: {
              resi: order.resi,
              channel,
              warehouseId: order.warehouseId,
              orderDate: order.orderDate,
              rawItemName: order.rawItemName,
              items: { create: order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) },
            },
          })
        )
      );
      pendingCreated += chunk.length;
    }
  } else {
    // Outflow direct: chunked transactions, recordOutflow dengan tx.
    const outflows = [...outflowMap.values()];
    const CHUNK = 25;
    for (let i = 0; i < outflows.length; i += CHUNK) {
      const chunk = outflows.slice(i, i + CHUNK);
      await prisma.$transaction(async (tx) => {
        for (const out of chunk) {
          // After-the-fact (barang sudah kirim via marketplace) — JANGAN di-gate, sale itu fakta.
          await recordOutflow(out.productId, out.warehouseId, out.date, out.qty, tx, { allowNegative: true });
        }
      }, { timeout: 30_000 });
      outflowProcessed += chunk.length;
    }
  }

  return { pendingCreated, pendingSkipped, outflowProcessed };
}
