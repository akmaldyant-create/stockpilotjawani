import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

// Exact header names to look for (in priority order)
const SKU_HEADERS = ["sku", "kode", "kode produk", "kode barang"];
const GUDANG_HEADERS = ["gudang", "warehouse", "lokasi"];
const STOCK_HEADERS = ["stock sekarang", "stok sekarang"];
// Fallback if exact not found
const STOCK_FALLBACK = ["stock", "stok", "qty", "quantity"];

function findColumn(headers: string[], primaryAliases: string[], fallbackAliases?: string[]): string | null {
  // First pass: exact match on primary aliases
  for (const h of headers) {
    const lower = h.toLowerCase().trim().replace(/^#\s*/, "");
    if (primaryAliases.some((a) => lower === a)) return h;
  }
  // Second pass: contains match on primary
  for (const h of headers) {
    const lower = h.toLowerCase().trim().replace(/^#\s*/, "");
    if (primaryAliases.some((a) => lower.includes(a))) return h;
  }
  // Third pass: fallback aliases
  if (fallbackAliases) {
    for (const h of headers) {
      const lower = h.toLowerCase().trim().replace(/^#\s*/, "");
      if (fallbackAliases.some((a) => lower === a || lower.includes(a))) return h;
    }
  }
  return null;
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/upload/gudang", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const rows = body.rows as Record<string, string>[];
    const headers = body.headers as string[];

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    // Auto-detect columns - "Stock Sekarang" has priority over "Stock Awal"
    const skuCol = findColumn(headers, SKU_HEADERS);
    const gudangCol = findColumn(headers, GUDANG_HEADERS);
    const stockCol = findColumn(headers, STOCK_HEADERS, STOCK_FALLBACK);

    if (!skuCol) {
      return NextResponse.json({ error: "Kolom SKU tidak ditemukan. Headers: " + headers.join(", ") }, { status: 400 });
    }
    if (!stockCol) {
      return NextResponse.json({ error: "Kolom Stock Sekarang tidak ditemukan. Headers: " + headers.join(", ") }, { status: 400 });
    }

    // Get warehouses
    const warehouses = await prisma.warehouse.findMany({ where: { isActive: true } });
    const warehouseMap = new Map(warehouses.map((w) => [w.name.toLowerCase(), w.id]));

    // Get products by SKU (direct match)
    const allSkus = [...new Set(rows.map((r) => (r[skuCol] ?? "").trim()).filter(Boolean))];
    const products = await prisma.product.findMany({
      where: { sku: { in: allSkus }, isActive: true },
      select: { id: true, sku: true },
    });
    const skuToId = new Map(products.map((p) => [p.sku, p.id]));

    // Load GudangMapping for fallback matching
    const gudangMappings = await prisma.gudangMapping.findMany({
      select: { gudangSku: true, productId: true },
    });
    const gudangSkuToProductId = new Map(gudangMappings.map((m) => [m.gudangSku, m.productId]));

    const today = new Date();
    const dateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    const results = {
      processed: 0,
      skipped: 0,
      errors: [] as string[],
      unmatchedSkus: [] as string[],
      warehouses: new Set<string>(),
      columns: { sku: skuCol, gudang: gudangCol ?? "(none)", stock: stockCol },
    };

    const chunkSize = 50;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);

      await prisma.$transaction(async (tx) => {
        for (let ci = 0; ci < chunk.length; ci++) {
          const row = chunk[ci];
          const rowNum = i + ci + 2;

          const sku = (row[skuCol] ?? "").trim();
          if (!sku) { results.skipped++; continue; }

          // Try direct SKU match, then fallback to GudangMapping
          let productId = skuToId.get(sku);
          if (!productId) {
            productId = gudangSkuToProductId.get(sku);
          }
          if (!productId) {
            if (!results.unmatchedSkus.includes(sku)) results.unmatchedSkus.push(sku);
            // Save to UnmappedItem with source "gudang"
            prisma.unmappedItem.upsert({
              where: { itemName_source: { itemName: sku, source: "gudang" } },
              create: { itemName: sku, source: "gudang", orderCount: 1 },
              update: { orderCount: { increment: 1 }, lastSeen: new Date() },
            }).catch(() => {});
            results.skipped++;
            continue;
          }

          const stockVal = (row[stockCol] ?? "0").replace(/,/g, "");
          const qty = parseInt(stockVal) || 0;

          // Determine warehouse from Gudang column
          let warehouseId: string | undefined;
          let warehouseName = "";

          if (gudangCol && row[gudangCol]) {
            warehouseName = row[gudangCol].trim().toLowerCase();
            warehouseId = warehouseMap.get(warehouseName);

            if (!warehouseId) {
              // Partial match
              for (const [name, id] of warehouseMap) {
                if (warehouseName.includes(name) || name.includes(warehouseName)) {
                  warehouseId = id;
                  warehouseName = name;
                  break;
                }
              }
            }
          }

          if (!warehouseId) {
            if (gudangCol && row[gudangCol]?.trim()) {
              results.errors.push(`Baris ${rowNum}: Gudang "${row[gudangCol]}" tidak dikenali`);
            }
            results.skipped++;
            continue;
          }

          results.warehouses.add(warehouseName);

          // Update inventory
          await tx.inventory.upsert({
            where: { productId_warehouseId: { productId, warehouseId } },
            create: { productId, warehouseId, quantity: qty },
            update: { quantity: qty },
          });

          // Save snapshot
          await tx.stockSnapshot.upsert({
            where: { productId_warehouseId_date: { productId, warehouseId, date: dateOnly } },
            create: { productId, warehouseId, date: dateOnly, quantity: qty },
            update: { quantity: qty },
          });

          // Log stock movement for audit trail
          await tx.stockMovement.create({
            data: {
              productId,
              warehouseId,
              type: "SNAPSHOT",
              quantity: qty,
              note: "Snapshot upload (gudang)",
            },
          });

          results.processed++;
        }
      });
    }

    return NextResponse.json({
      processed: results.processed,
      skipped: results.skipped,
      errors: results.errors.slice(0, 20),
      warehouses: [...results.warehouses],
      columns: results.columns,
    });
  } catch (error) {
    console.error("Gudang upload error:", error);
    return NextResponse.json(
      { error: "Upload gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}
