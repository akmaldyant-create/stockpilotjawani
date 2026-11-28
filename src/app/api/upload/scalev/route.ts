import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { upsertDailySales, flushPendingScalevSalesForItem } from "@/lib/upload-helpers";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";
import { buildScalevMappingLookups, resolveScalevMappings } from "@/lib/scalev-mapping-resolve";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

// Scalev = sales-only source (konsep data flow user).
// Outflow path sudah di-strip dari route ini — untuk barang keluar pakai Shopee/Mengantar.
export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/upload/scalev", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const rawMode = (body.mode as string) ?? "sales";
    if (rawMode !== "sales") {
      return NextResponse.json(
        { error: "Scalev hanya untuk sales, bukan barang keluar. Pakai Shopee/Mengantar untuk outflow." },
        { status: 400 }
      );
    }
    const rows = body.rows as {
      item_name: string;
      item_quantity: string;
      date: string;
      order_status: string;
    }[];

    const dateFrom = body.dateFrom as string | undefined;
    const dateTo = body.dateTo as string | undefined;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    let deletedCount = 0;

    // Reversal: hapus DailySales existing di range + hapus PendingScalevSale
    // supaya re-upload range overlap gak bikin row duplikat.
    if (dateFrom && dateTo) {
      const from = new Date(dateFrom);
      const to = new Date(dateTo);
      to.setHours(23, 59, 59, 999);

      const deleted = await prisma.dailySales.deleteMany({
        where: { date: { gte: from, lte: to }, channel: "scalev" },
      });
      deletedCount = deleted.count;

      await prisma.pendingScalevSale.deleteMany({
        where: { orderDate: { gte: from, lte: to }, source: "scalev" },
      });
    }

    // 1. Load saved mappings (1 item can map to multiple products — bundle).
    // CSV Scalev tidak punya variant id → resolve by itemName (fallback).
    const savedMappings = await prisma.scalevMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    });
    const mappingLookups = buildScalevMappingLookups(savedMappings);

    // 2. Collect status valid untuk sales. Shopee/Scalev kirim row dengan berbagai status,
    // semua yang dianggap "udah jadi sales" masuk ke DailySales.
    // Note: shipped/completed juga di-treat sebagai sales (order udah terjual, cuma beda
    // status milestone). Ini konsisten dengan logic upload sebelumnya.
    const validSalesStatuses = new Set([
      "confirmed", "ready", "in_process", "shipped", "completed",
    ]);

    const uniqueItems = new Set<string>();
    for (const row of rows) {
      const status = (row.order_status ?? "").toLowerCase().trim();
      if (!validSalesStatuses.has(status)) continue;
      const itemName = (row.item_name ?? "").trim();
      if (itemName) uniqueItems.add(itemName);
    }

    const unmappedItems: string[] = [];
    for (const itemName of uniqueItems) {
      if (!resolveScalevMappings(mappingLookups, null, itemName)) {
        unmappedItems.push(itemName);
      }
    }

    if (unmappedItems.length > 0) {
      await bulkUpsertUnmappedItems(unmappedItems, "scalev");
    }

    function matchProducts(itemName: string) {
      return resolveScalevMappings(mappingLookups, null, itemName);
    }

    const results = {
      salesProcessed: 0,
      parkingLotPersisted: 0,
      parkingLotFlushed: 0,
      skipped: 0,
      unmatched: [] as string[],
      matched: {} as Record<string, string>,
    };

    // Parking lot rows: row yang itemName belum di-mapping. Di-persist ke
    // PendingScalevSale, nanti auto-flush saat user bikin mapping untuk itemName tsb.
    const pendingScalevRows: { itemName: string; orderDate: Date; quantity: number; source: string }[] = [];

    // Group sales by (productId, date) untuk minimize DailySales upsert
    const salesMap = new Map<string, { productId: string; date: Date; qty: number }>();

    // Multi-product transaction: row dengan status kosong tapi item_name ada = inherit dari row sebelumnya
    let lastStatus = "";
    let lastDate = "";

    for (const row of rows) {
      let status = (row.order_status ?? "").toLowerCase().trim();
      let dateStr = row.date ?? "";

      if (!status && (row.item_name ?? "").trim()) {
        status = lastStatus;
        if (!dateStr) dateStr = lastDate;
      }

      if (status) {
        lastStatus = status;
        if (dateStr) lastDate = dateStr;
      }

      if (!validSalesStatuses.has(status)) {
        results.skipped++;
        continue;
      }

      const qty = parseInt(row.item_quantity) || 0;
      if (qty <= 0) { results.skipped++; continue; }

      const itemName = (row.item_name ?? "").trim();
      if (!itemName) { results.skipped++; continue; }

      const products = matchProducts(itemName);
      if (!products) {
        if (!results.unmatched.includes(itemName)) results.unmatched.push(itemName);
        results.skipped++;

        // Parking lot: simpan row full data supaya bisa auto-flush saat mapping dibuat
        const dateOnly = dateStr ? new Date(dateStr.split(" ")[0]) : new Date();
        const normalized = new Date(dateOnly.getFullYear(), dateOnly.getMonth(), dateOnly.getDate());
        pendingScalevRows.push({
          itemName,
          orderDate: normalized,
          quantity: qty,
          source: "scalev",
        });
        continue;
      }

      results.matched[itemName] = products.map((p) => p.sku).join(", ");

      // Process each mapped product (supports bundles: 1 item → N products)
      for (const product of products) {
        const actualQty = qty * product.qtyPerOrder;
        const dateOnly = dateStr ? new Date(dateStr.split(" ")[0]) : new Date();
        const normalized = new Date(dateOnly.getFullYear(), dateOnly.getMonth(), dateOnly.getDate());

        const salesKey = `${product.id}_${normalized.toISOString()}`;
        const existing = salesMap.get(salesKey);
        if (existing) { existing.qty += actualQty; }
        else { salesMap.set(salesKey, { productId: product.id, date: normalized, qty: actualQty }); }
      }
    }

    // Persist parking lot rows (batch insert)
    if (pendingScalevRows.length > 0) {
      await prisma.pendingScalevSale.createMany({ data: pendingScalevRows });
      results.parkingLotPersisted = pendingScalevRows.length;
    }

    // Upsert DailySales (channel = "scalev")
    results.salesProcessed = await upsertDailySales(salesMap, "scalev");

    // Auto-flush parking lot: untuk itemName yang SEKARANG udah punya mapping, tapi
    // sempet ke-park di upload sebelumnya. Jarang terjadi (biasanya mapping dibuat
    // dulu baru upload), tapi covered untuk konsistensi.
    const matchedItemNames = Object.keys(results.matched);
    for (const itemName of matchedItemNames) {
      results.parkingLotFlushed += await flushPendingScalevSalesForItem(itemName);
    }

    // Build product summary for result page
    const productSummary: { sku: string; name: string; qty: number }[] = [];
    const summaryMap = new Map<string, { sku: string; name: string; qty: number }>();
    for (const sale of salesMap.values()) {
      const mapping = savedMappings.find(m => m.product.id === sale.productId);
      if (mapping) {
        const existing = summaryMap.get(sale.productId);
        if (existing) { existing.qty += sale.qty; }
        else { summaryMap.set(sale.productId, { sku: mapping.product.sku, name: mapping.itemName, qty: sale.qty }); }
      }
    }
    for (const v of summaryMap.values()) productSummary.push(v);
    productSummary.sort((a, b) => b.qty - a.qty);

    return NextResponse.json({ ...results, deleted: deletedCount, productSummary });
  } catch (error) {
    console.error("Scalev upload error:", error);
    return NextResponse.json(
      { error: "Upload gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}
