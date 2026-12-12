import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { mergeOutboundWarehouse } from "@/lib/packing-scan-warehouse";
import { upsertDailySales, processOutflowOrOutbound } from "@/lib/upload-helpers";
import { bulkUpsertUnmappedShopeeItems } from "@/lib/bulk-unmapped";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { normalizeResi } from "@/lib/rts-courier-rules";
import {
  loadShopeeKilatResiMap,
  settleShopeeKilatSold,
  type SettleKilatEntry,
} from "@/domains/shopee-kilat/settle-sold";

export const maxDuration = 30;

const PENDING_SCAN_STATUSES = new Set(["perlu dikirim"]);

/**
 * Sales = semua status non-kosong kecuali batal/dibatalkan.
 * Antrian Scan Packing = pesanan berstatus "Perlu Dikirim" dengan No. Resi.
 * Tidak pernah memotong stok langsung (stok hanya keluar saat Scan Packing).
 */
function isValidStatus(status: string): boolean {
  const lower = status.toLowerCase().trim();
  return Boolean(lower) && !lower.includes("batal");
}

function isPendingScanStatus(status: string): boolean {
  return PENDING_SCAN_STATUSES.has(status.toLowerCase().trim());
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const apiAuth = await requireApiAccess("/api/upload/shopee", "POST");
    if (apiAuth.response) return apiAuth.response;

    const body = await request.json();
    const { dateFrom, dateTo, rows } = body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    let deletedCount = 0;

    if (dateFrom && dateTo) {
      const from = new Date(dateFrom);
      const to = new Date(dateTo);
      to.setHours(23, 59, 59, 999);

      const deleted = await prisma.dailySales.deleteMany({
        where: { date: { gte: from, lte: to }, channel: "shopee" },
      });
      deletedCount = deleted.count;

      // Hapus parking-lot rows di range yang sama supaya tidak dobel saat re-upload.
      await prisma.pendingShopeeOrder.deleteMany({
        where: { orderDate: { gte: from, lte: to } },
      });
    }

    const savedMappings = await prisma.shopeeMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    });
    const mappingLookup = new Map<
      string,
      { id: string; sku: string; qtyPerOrder: number; warehouseId: string | null }[]
    >();
    for (const m of savedMappings) {
      const key = `${m.skuInduk.toLowerCase().trim()}|${m.namaVariasi.toLowerCase().trim()}`;
      const entry = {
        id: m.product.id,
        sku: m.product.sku,
        qtyPerOrder: m.qtyPerOrder,
        warehouseId: m.warehouseId,
      };
      const existing = mappingLookup.get(key);
      if (existing) existing.push(entry);
      else mappingLookup.set(key, [entry]);
    }

    const unmappedItems: { skuInduk: string; namaVariasi: string }[] = [];
    const pendingRows: {
      skuInduk: string;
      namaVariasi: string;
      orderDate: Date;
      quantity: number;
      resi: string | null;
      status: string;
      waktuPengiriman: string | null;
      mode: string;
    }[] = [];
    const seenPairs = new Set<string>();

    const results = {
      salesProcessed: 0,
      pendingCreated: 0,
      pendingSkipped: 0,
      kilatSettled: 0,
      kilatAlreadySold: 0,
      kilatNotYetSent: 0,
      kilatShortStock: [] as string[],
      skipped: 0,
      unmappedCount: 0,
      matched: {} as Record<string, string>,
    };

    const kilatMap = await loadShopeeKilatResiMap(
      rows.map((r: { resi?: string }) => String(r?.resi ?? "")),
    );
    const kilatToSettle = new Map<string, SettleKilatEntry>();
    const kilatVirtualWhNames = new Map<string, string>();
    const kilatCountedResis = new Set<string>();

    const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();
    const outboundMap = new Map<
      string,
      {
        resi: string;
        warehouseId: string | null;
        orderDate: Date;
        rawItemName: string;
        items: { productId: string; quantity: number }[];
      }
    >();

    for (const row of rows) {
      const status = (row.status ?? "").trim();
      if (!isValidStatus(status)) {
        results.skipped++;
        continue;
      }

      const skuInduk = (row.skuInduk ?? "").trim();
      const namaVariasi = (row.namaVariasi ?? "").trim();
      const qty = parseInt(row.jumlah) || 0;
      if (!skuInduk || qty <= 0) {
        results.skipped++;
        continue;
      }

      const lookupKey = `${skuInduk.toLowerCase()}|${namaVariasi.toLowerCase()}`;
      const products = mappingLookup.get(lookupKey);

      if (!products) {
        const pairKey = `${skuInduk}|${namaVariasi}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          unmappedItems.push({ skuInduk, namaVariasi });
        }

        const salesDateStr = (row.waktuPesananDibuat ?? row.waktuPembayaran ?? "").trim();
        const salesDate = salesDateStr ? new Date(salesDateStr.split(" ")[0]) : new Date();
        const normalizedDate = new Date(
          salesDate.getFullYear(),
          salesDate.getMonth(),
          salesDate.getDate(),
        );
        const resi = (row.resi ?? "").trim() || null;
        const waktuPengiriman = (row.waktuPengiriman ?? "").trim() || null;

        pendingRows.push({
          skuInduk,
          namaVariasi,
          orderDate: normalizedDate,
          quantity: qty,
          resi,
          status,
          waktuPengiriman,
          mode: "both",
        });

        results.skipped++;
        continue;
      }

      results.matched[`${skuInduk} - ${namaVariasi}`] = products.map((p) => p.sku).join(", ");

      const salesDateStr = row.waktuPesananDibuat ?? row.waktuPembayaran ?? "";
      const salesDate = salesDateStr ? new Date(salesDateStr.split(" ")[0]) : new Date();
      const normalizedSales = new Date(
        salesDate.getFullYear(),
        salesDate.getMonth(),
        salesDate.getDate(),
      );

      const resi = normalizeResi(row.resi ?? "");
      const kilatParcel = resi ? kilatMap.get(resi) : undefined;
      const shouldQueuePacking = !kilatParcel && isPendingScanStatus(status) && Boolean(resi);
      const shippedStr = row.waktuPengiriman ?? salesDateStr ?? "";
      const shippedDate = shippedStr ? new Date(shippedStr.split(" ")[0]) : new Date();
      const normalizedShipped = new Date(
        shippedDate.getFullYear(),
        shippedDate.getMonth(),
        shippedDate.getDate(),
      );

      if (kilatParcel && !kilatCountedResis.has(resi)) {
        kilatCountedResis.add(resi);
        kilatVirtualWhNames.set(kilatParcel.virtualWarehouseId, kilatParcel.virtualWarehouseName);
        if (kilatParcel.status === "IN_CONSIGNMENT") {
          kilatToSettle.set(resi, {
            parcelId: kilatParcel.id,
            resi: kilatParcel.resi,
            virtualWarehouseId: kilatParcel.virtualWarehouseId,
            soldDate: normalizedShipped,
            shopeeOrderNo: (row.noPesanan ?? "").trim() || null,
            items: kilatParcel.items,
          });
        } else if (kilatParcel.status === "SOLD" || kilatParcel.status === "RETURNED_RTS") {
          results.kilatAlreadySold++;
        } else if (kilatParcel.status === "PENDING_SEND") {
          results.kilatNotYetSent++;
        }
      }

      for (const product of products) {
        const actualQty = qty * product.qtyPerOrder;

        const salesKey = `${product.id}_${normalizedSales.toISOString()}`;
        const existingSale = salesMap.get(salesKey);
        if (existingSale) {
          existingSale.qty += actualQty;
        } else {
          salesMap.set(salesKey, { productId: product.id, date: normalizedSales, qty: actualQty });
        }

        if (shouldQueuePacking) {
          const existing = outboundMap.get(resi);
          if (existing) {
            const existingItem = existing.items.find((i) => i.productId === product.id);
            if (existingItem) existingItem.quantity += actualQty;
            else existing.items.push({ productId: product.id, quantity: actualQty });
            existing.warehouseId = mergeOutboundWarehouse(
              existing.warehouseId,
              product.warehouseId,
            );
          } else {
            outboundMap.set(resi, {
              resi,
              warehouseId: product.warehouseId,
              orderDate: normalizedShipped,
              rawItemName: `${skuInduk} - ${namaVariasi}`,
              items: [{ productId: product.id, quantity: actualQty }],
            });
          }
        }
      }
    }

    await bulkUpsertUnmappedShopeeItems(unmappedItems);
    results.unmappedCount = unmappedItems.length;

    if (pendingRows.length > 0) {
      await prisma.pendingShopeeOrder.createMany({ data: pendingRows });
    }

    results.salesProcessed = await upsertDailySales(salesMap, "shopee");

    const outboundResult = await processOutflowOrOutbound({
      pendingScan: true,
      channel: "shopee",
      outboundMap,
    });
    results.pendingCreated = outboundResult.pendingCreated;
    results.pendingSkipped = outboundResult.pendingSkipped;

    if (kilatToSettle.size > 0) {
      const settled = await settleShopeeKilatSold(
        Array.from(kilatToSettle.values()),
        { virtualWarehouseNames: kilatVirtualWhNames },
      );
      results.kilatSettled = settled.settled;
      results.kilatAlreadySold += settled.alreadySold;
      results.kilatShortStock = settled.shortStockResis;
    }

    return NextResponse.json({ ...results, deleted: deletedCount });
  } catch (error) {
    console.error("Shopee upload error:", error);
    return NextResponse.json(
      { error: "Upload gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}
