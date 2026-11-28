import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { mergeOutboundWarehouse } from "@/lib/packing-scan-warehouse";
import { reverseOutflowsInRange, upsertDailySales, processOutflowOrOutbound } from "@/lib/upload-helpers";
import { bulkUpsertUnmappedShopeeItems } from "@/lib/bulk-unmapped";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

const OUTFLOW_STATUSES = new Set(["selesai", "telah dikirim"]);
const PENDING_SCAN_STATUSES = new Set(["perlu dikirim"]);

/**
 * Sales = semua status kecuali batal/dibatalkan.
 * Pending scan = hanya "perlu dikirim".
 */
function isValidStatus(status: string): boolean {
  const lower = status.toLowerCase().trim();
  if (!lower) return false;
  // Blacklist: batal/dibatalkan/pembatalan
  if (lower.includes("batal")) return false;
  return true;
}

function isOutflowStatus(status: string, pendingScan: boolean | undefined): boolean {
  const lower = status.toLowerCase().trim();
  if (pendingScan) {
    // Pending scan mode: only "Perlu Dikirim" becomes pending scan
    return PENDING_SCAN_STATUSES.has(lower);
  }
  // Direct outflow mode: already-shipped orders
  return OUTFLOW_STATUSES.has(lower) || lower.startsWith("pesanan diterima");
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/upload/shopee", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const mode = (body.mode as string) ?? "both"; // "sales" | "outflow" | "both"
    const pendingScan = body.pendingScan as boolean | undefined;
    const { dateFrom, dateTo, rows } = body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    let deletedCount = 0;

    if (dateFrom && dateTo) {
      const from = new Date(dateFrom);
      const to = new Date(dateTo);
      to.setHours(23, 59, 59, 999);

      if (mode === "sales" || mode === "both") {
        const deleted = await prisma.dailySales.deleteMany({
          where: { date: { gte: from, lte: to }, channel: "shopee" },
        });
        deletedCount = deleted.count;
      }

      if (!pendingScan && (mode === "outflow" || mode === "both")) {
        await reverseOutflowsInRange(from, to);
      }

      // Delete pending parking-lot rows in date range (prevent duplicates on re-upload)
      await prisma.pendingShopeeOrder.deleteMany({
        where: { orderDate: { gte: from, lte: to } },
      });
    }

    // Load Shopee mappings — 1 item can map to multiple products
    const savedMappings = await prisma.shopeeMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    });
    const mappingLookup = new Map<string, { id: string; sku: string; qtyPerOrder: number; warehouseId: string | null }[]>();
    for (const m of savedMappings) {
      const key = `${m.skuInduk.toLowerCase().trim()}|${m.namaVariasi.toLowerCase().trim()}`;
      const entry = { id: m.product.id, sku: m.product.sku, qtyPerOrder: m.qtyPerOrder, warehouseId: m.warehouseId };
      const existing = mappingLookup.get(key);
      if (existing) existing.push(entry);
      else mappingLookup.set(key, [entry]);
    }

    const unmappedItems: { skuInduk: string; namaVariasi: string }[] = [];
    const pendingRows: { skuInduk: string; namaVariasi: string; orderDate: Date; quantity: number; resi: string | null; status: string; waktuPengiriman: string | null; mode: string }[] = [];
    const seenPairs = new Set<string>();

    const results = {
      salesProcessed: 0,
      outflowProcessed: 0,
      pendingCreated: 0,
      pendingSkipped: 0,
      skipped: 0,
      unmappedCount: 0,
      noWarehouseCount: 0,
      matched: {} as Record<string, string>,
    };

    const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();
    const outflowMap = new Map<string, { productId: string; warehouseId: string; date: Date; qty: number }>();
    const outboundMap = new Map<string, {
      resi: string; warehouseId: string | null; orderDate: Date; rawItemName: string;
      items: { productId: string; quantity: number }[];
    }>();

    for (const row of rows) {
      const status = (row.status ?? "").trim();
      if (!isValidStatus(status)) { results.skipped++; continue; }

      const skuInduk = (row.skuInduk ?? "").trim();
      const namaVariasi = (row.namaVariasi ?? "").trim();
      const qty = parseInt(row.jumlah) || 0;
      if (!skuInduk || qty <= 0) { results.skipped++; continue; }

      const lookupKey = `${skuInduk.toLowerCase()}|${namaVariasi.toLowerCase()}`;
      const products = mappingLookup.get(lookupKey);

      if (!products) {
        const pairKey = `${skuInduk}|${namaVariasi}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          unmappedItems.push({ skuInduk, namaVariasi });
        }

        // Park unmapped row for auto-flush when mapping is created
        const salesDateStr = (row.waktuPesananDibuat ?? row.waktuPembayaran ?? "").trim();
        const salesDate = salesDateStr ? new Date(salesDateStr.split(" ")[0]) : new Date();
        const normalizedDate = new Date(salesDate.getFullYear(), salesDate.getMonth(), salesDate.getDate());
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
          mode,
        });

        results.skipped++;
        continue;
      }

      results.matched[`${skuInduk} - ${namaVariasi}`] = products.map((p) => p.sku).join(", ");

      // Process each mapped product (supports bundles)
      for (const product of products) {
        const actualQty = qty * product.qtyPerOrder;

        // Sales date dari "Waktu Pesanan Dibuat" (fallback ke waktuPembayaran kalau kosong)
        const salesDateStr = row.waktuPesananDibuat ?? row.waktuPembayaran ?? "";

        if (mode === "sales" || mode === "both") {
          const salesDate = salesDateStr ? new Date(salesDateStr.split(" ")[0]) : new Date();
          const normalizedSales = new Date(salesDate.getFullYear(), salesDate.getMonth(), salesDate.getDate());

          const salesKey = `${product.id}_${normalizedSales.toISOString()}`;
          const existingSale = salesMap.get(salesKey);
          if (existingSale) { existingSale.qty += actualQty; }
          else { salesMap.set(salesKey, { productId: product.id, date: normalizedSales, qty: actualQty }); }
        }

        // Antrian scan boleh tanpa gudang. Mode langsung tetap butuh gudang di mapping.
        if ((mode === "outflow" || mode === "both") && isOutflowStatus(status, pendingScan)) {
          const shippedStr = row.waktuPengiriman ?? salesDateStr ?? "";
          const shippedDate = shippedStr ? new Date(shippedStr.split(" ")[0]) : new Date();
          const normalizedShipped = new Date(shippedDate.getFullYear(), shippedDate.getMonth(), shippedDate.getDate());

          const resi = (row.resi ?? "").trim();

          if (pendingScan && resi) {
            const existing = outboundMap.get(resi);
            if (existing) {
              const existingItem = existing.items.find((i) => i.productId === product.id);
              if (existingItem) existingItem.quantity += actualQty;
              else existing.items.push({ productId: product.id, quantity: actualQty });
              existing.warehouseId = mergeOutboundWarehouse(existing.warehouseId, product.warehouseId);
            } else {
              outboundMap.set(resi, {
                resi, warehouseId: product.warehouseId, orderDate: normalizedShipped,
                rawItemName: `${skuInduk} - ${namaVariasi}`,
                items: [{ productId: product.id, quantity: actualQty }],
              });
            }
          } else if (!pendingScan && product.warehouseId) {
            const outKey = `${product.id}_${product.warehouseId}_${normalizedShipped.toISOString()}`;
            const existingOut = outflowMap.get(outKey);
            if (existingOut) { existingOut.qty += actualQty; }
            else { outflowMap.set(outKey, { productId: product.id, warehouseId: product.warehouseId, date: normalizedShipped, qty: actualQty }); }
          } else if (!pendingScan && !product.warehouseId) {
            results.noWarehouseCount++;
          }
        }
      }
    }

    // Save unmapped items (bulk — 3 queries instead of N)
    await bulkUpsertUnmappedShopeeItems(unmappedItems);
    results.unmappedCount = unmappedItems.length;

    // Bulk insert pending rows (parking lot)
    if (pendingRows.length > 0) {
      await prisma.pendingShopeeOrder.createMany({ data: pendingRows });
    }

    // Upsert sales
    results.salesProcessed = await upsertDailySales(salesMap, "shopee");

    // Record outflow or create pending outbound orders
    const outflowResult = await processOutflowOrOutbound({
      pendingScan, channel: "shopee", outboundMap, outflowMap,
    });
    results.pendingCreated = outflowResult.pendingCreated;
    results.pendingSkipped = outflowResult.pendingSkipped;
    results.outflowProcessed = outflowResult.outflowProcessed;

    return NextResponse.json({ ...results, deleted: deletedCount });
  } catch (error) {
    console.error("Shopee upload error:", error);
    return NextResponse.json(
      { error: "Upload gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}
