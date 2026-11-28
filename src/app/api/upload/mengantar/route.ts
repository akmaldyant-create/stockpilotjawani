import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";
import { reverseOutflowsInRange, processOutflowOrOutbound } from "@/lib/upload-helpers";
import { buildScalevMappingLookups, resolveScalevMappings } from "@/lib/scalev-mapping-resolve";

export const maxDuration = 30;

/**
 * Extract product name and qty from a single product string.
 * "SCRUB BRUSH - Sikat Lantai 2in1 (1 Pcs)" → { name: "SCRUB BRUSH - Sikat Lantai 2in1", qty: 1 }
 */
function parseSingleProduct(desc: string): { name: string; qty: number } {
  const match = desc.match(/\((\d+)\s*Pcs\)\s*$/i);
  if (match) {
    const name = desc.slice(0, match.index!).trim();
    return { name, qty: parseInt(match[1]) };
  }
  return { name: desc.trim(), qty: 1 };
}

/**
 * Parse Goods Description that may contain multiple products separated by comma.
 * "KAFTANARA - ALL SIZE - Hijau - 1pcs (1 Pcs), KAFTANARA - ALL SIZE - Maron - 1pcs"
 * → [{ name: "KAFTANARA - ALL SIZE - Hijau - 1pcs", qty: 1 }, { name: "KAFTANARA - ALL SIZE - Maron - 1pcs", qty: 1 }]
 *
 * Strategy: split by "), " or by ", " where next segment starts with uppercase letter
 * then parse each segment individually.
 */
function parseGoodsDescription(desc: string): { name: string; qty: number }[] {
  if (!desc.trim()) return [];

  // Split by "(X Pcs), " pattern — this reliably separates multi-product entries
  // e.g. "Product A (1 Pcs), Product B (1 Pcs)" or "Product A (1 Pcs), Product B"
  const segments: string[] = [];
  let remaining = desc;

  while (remaining.length > 0) {
    const match = remaining.match(/\(\d+\s*Pcs\)\s*,\s*/i);
    if (match && match.index !== undefined) {
      // Found "(X Pcs), " — everything before + the Pcs part is one product
      const endIdx = match.index + match[0].length;
      const segment = remaining.slice(0, match.index + match[0].trimEnd().length).replace(/,\s*$/, "").trim();
      segments.push(segment);
      remaining = remaining.slice(endIdx).trim();
    } else {
      // No more "(X Pcs), " patterns — rest is last product
      segments.push(remaining.trim());
      break;
    }
  }

  return segments.filter(Boolean).map(parseSingleProduct);
}

/**
 * Parse date from "DD-MM-YYYY HH:mm" format
 */
function parseMengantarDate(dateStr: string): Date {
  // "01-04-2026 23:25" → 2026-04-01
  const parts = dateStr.split(" ")[0]?.split("-");
  if (parts && parts.length === 3) {
    const [day, month, year] = parts;
    return new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
  }
  return new Date();
}

import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/upload/mengantar", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const { dateFrom, dateTo, rows, pendingScan } = body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    // Reverse existing outflows in date range — only when NOT using pending scan
    if (!pendingScan && dateFrom && dateTo) {
      await reverseOutflowsInRange(new Date(dateFrom), new Date(dateTo));
    }

    // Load ScalevMapping for matching (supports bundles: 1 item → multiple products).
    // Mengantar pakai nama barang (bukan Scalev variant id) → resolve by itemName.
    const savedMappings = await prisma.scalevMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    });
    const mappingLookups = buildScalevMappingLookups(savedMappings);

    // Load warehouses
    const warehouses = await prisma.warehouse.findMany({ where: { isActive: true } });
    const warehouseByName = new Map(warehouses.map((w) => [w.name, w.id]));

    const results = {
      outflowProcessed: 0,
      pendingCreated: 0,
      pendingSkipped: 0,
      skipped: 0,
      noWarehouseCount: 0,
      unmatched: [] as string[],
      matched: {} as Record<string, string>,
    };

    // Group outflow by product+warehouse+date (old mode)
    const outflowMap = new Map<string, { productId: string; warehouseId: string; date: Date; qty: number }>();
    // Group outbound orders by resi (new pending scan mode)
    const outboundMap = new Map<string, {
      resi: string; warehouseId: string; orderDate: Date; rawItemName: string;
      items: { productId: string; quantity: number }[];
    }>();
    const unmappedNames = new Set<string>();

    const SKIP_STATUSES = new Set(["pending pickup"]);

    for (const row of rows) {
      const lastStatus = (row.lastStatus ?? "").toLowerCase().trim();
      // In pending scan mode, we WANT pending pickup orders (that's the whole point)
      if (!pendingScan && SKIP_STATUSES.has(lastStatus)) { results.skipped++; continue; }

      const goodsDesc = (row.goodsDescription ?? "").trim();
      if (!goodsDesc) { results.skipped++; continue; }

      const parsedProducts = parseGoodsDescription(goodsDesc);
      if (parsedProducts.length === 0) { results.skipped++; continue; }

      const senderName = row.senderName ?? "";
      const warehouseName = parseOriginToWarehouse(senderName);
      const warehouseId = warehouseName ? warehouseByName.get(warehouseName) : null;

      if (!warehouseId) { results.noWarehouseCount++; results.skipped++; continue; }

      const createDate = row.createDate ?? "";
      const date = parseMengantarDate(createDate);
      const normalized = new Date(date.getFullYear(), date.getMonth(), date.getDate());

      const orderQty = parseInt(row.quantity) || 1;
      const resi = (row.trackingId ?? "").replace(/^'/, "").trim();

      for (const { name: productName } of parsedProducts) {
        if (!productName) continue;

        const products = resolveScalevMappings(mappingLookups, null, productName);
        if (!products) {
          if (!unmappedNames.has(productName)) {
            unmappedNames.add(productName);
            results.unmatched.push(productName);
          }
          continue;
        }

        results.matched[productName] = products.map((p) => p.sku).join(", ");

        for (const product of products) {
          const actualQty = orderQty * product.qtyPerOrder;

          if (pendingScan) {
            // NEW: Accumulate items per resi for OutboundOrder creation
            if (!resi) { results.skipped++; continue; }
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
          } else {
            // OLD: Direct outflow
            const key = `${product.id}_${warehouseId}_${normalized.toISOString()}`;
            const existing = outflowMap.get(key);
            if (existing) { existing.qty += actualQty; }
            else { outflowMap.set(key, { productId: product.id, warehouseId, date: normalized, qty: actualQty }); }
          }
        }
      }
    }

    // Save unmapped items
    for (const name of unmappedNames) {
      await prisma.unmappedItem.upsert({
        where: { itemName_source: { itemName: name, source: "mengantar" } },
        create: { itemName: name, source: "mengantar", orderCount: 1 },
        update: { orderCount: { increment: 1 }, lastSeen: new Date() },
      });
    }

    // Record outflow or create pending outbound orders
    const outflowResult = await processOutflowOrOutbound({
      pendingScan, channel: "mengantar", outboundMap, outflowMap,
    });
    results.pendingCreated = outflowResult.pendingCreated;
    results.pendingSkipped = outflowResult.pendingSkipped;
    results.outflowProcessed = outflowResult.outflowProcessed;

    return NextResponse.json(results);
  } catch (error) {
    console.error("Mengantar upload error:", error);
    return NextResponse.json(
      { error: "Upload gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}
