import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 15;

/**
 * Preview upload — matching only, NO database writes.
 * Returns matched products, unmatched items, and per-product summary.
 * Supports: scalev, shopee, mengantar
 */
export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/upload/preview", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const { format, rows } = body; // format: "scalev" | "shopee" | "mengantar"

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    if (format === "scalev" || format === "mengantar") {
      return handleScalevPreview(rows, format);
    } else if (format === "shopee") {
      return handleShopeePreview(rows);
    }

    return NextResponse.json({ error: "Format tidak dikenali" }, { status: 400 });
  } catch (error) {
    console.error("Preview error:", error);
    return NextResponse.json({ error: "Preview gagal" }, { status: 500 });
  }
}

async function handleScalevPreview(rows: Record<string, string>[], format: string) {
  // Load mappings
  const savedMappings = await prisma.scalevMapping.findMany({
    include: { product: { select: { id: true, sku: true, name: true } } },
  });
  const mappingLookup = new Map(
    savedMappings.map((m) => [
      m.itemName.toLowerCase().trim(),
      { ...m.product, qtyPerOrder: m.qtyPerOrder },
    ])
  );

  const salesStatuses = new Set(["confirmed", "ready", "in_process", "shipped", "completed"]);

  const matched = new Map<string, { sku: string; name: string; itemName: string; qty: number }>();
  const unmatchedSet = new Map<string, { itemName: string; qty: number }>();
  let totalRows = 0;
  let skipped = 0;

  // Track last row for multi-product inheritance
  let lastStatus = "";
  let lastOrigin = "";

  for (const row of rows) {
    let itemName: string;
    let qty: number;
    let status: string;
    let origin: string;

    if (format === "mengantar") {
      const goodsDesc = (row.goodsDescription ?? "").trim();
      if (!goodsDesc) { skipped++; continue; }
      const products = parseMengantarProducts(goodsDesc);
      origin = row.senderName ?? "";
      const orderQty = parseInt(row.quantity) || 1;
      for (const p of products) {
        totalRows++;
        const product = mappingLookup.get(p.name.toLowerCase().trim());
        if (product) {
          const key = product.id;
          const existing = matched.get(key);
          const actualQty = orderQty * product.qtyPerOrder;
          if (existing) { existing.qty += actualQty; }
          else { matched.set(key, { sku: product.sku, name: product.name, itemName: p.name, qty: actualQty }); }
        } else {
          const key = p.name.toLowerCase().trim();
          const existing = unmatchedSet.get(key);
          if (existing) { existing.qty += orderQty; }
          else { unmatchedSet.set(key, { itemName: p.name, qty: orderQty }); }
        }
      }
      continue;
    }

    // Scalev format
    status = (row.order_status ?? "").toLowerCase().trim();
    origin = row.origin ?? "";
    itemName = (row.item_name ?? "").trim();
    qty = parseInt(row.item_quantity) || 0;

    // Inherit from previous row for multi-product transactions
    if (!status && itemName) {
      status = lastStatus;
      if (!origin) origin = lastOrigin;
    }
    if (status) { lastStatus = status; if (origin) lastOrigin = origin; }

    if (!salesStatuses.has(status)) { skipped++; continue; }
    if (qty <= 0 || !itemName) { skipped++; continue; }

    totalRows++;
    const product = mappingLookup.get(itemName.toLowerCase().trim());
    if (product) {
      const key = product.id;
      const actualQty = qty * product.qtyPerOrder;
      const existing = matched.get(key);
      if (existing) { existing.qty += actualQty; }
      else { matched.set(key, { sku: product.sku, name: product.name, itemName, qty: actualQty }); }
    } else {
      const key = itemName.toLowerCase().trim();
      const existing = unmatchedSet.get(key);
      if (existing) { existing.qty += qty; }
      else { unmatchedSet.set(key, { itemName, qty }); }
    }
  }

  const products = await prisma.product.findMany({
    where: { isActive: true },
    select: { id: true, sku: true, name: true },
  });

  const matchedList = Array.from(matched.values()).sort((a, b) => b.qty - a.qty);
  const unmatchedList = Array.from(unmatchedSet.values()).sort((a, b) => b.qty - a.qty);

  return NextResponse.json({
    totalRows,
    skipped,
    matched: matchedList,
    unmatched: unmatchedList,
    matchedCount: matchedList.length,
    unmatchedCount: unmatchedList.length,
    products: products.map((p) => ({ id: p.id, sku: p.sku, name: p.name })),
  });
}

async function handleShopeePreview(rows: Record<string, string>[]) {
  const savedMappings = await prisma.shopeeMapping.findMany({
    include: { product: { select: { id: true, sku: true, name: true } } },
  });
  const mappingLookup = new Map(
    savedMappings.map((m) => [
      `${m.skuInduk.toLowerCase().trim()}|${m.namaVariasi.toLowerCase().trim()}`,
      { ...m.product, qtyPerOrder: m.qtyPerOrder },
    ])
  );

  const validStatuses = new Set(["selesai", "sedang dikirim", "telah dikirim"]);
  function isValid(s: string) {
    const lower = s.toLowerCase().trim();
    return validStatuses.has(lower) || lower.startsWith("pesanan diterima");
  }

  const matched = new Map<string, { sku: string; name: string; itemName: string; qty: number }>();
  const unmatchedSet = new Map<string, { itemName: string; skuInduk: string; namaVariasi: string; qty: number }>();
  let totalRows = 0;
  let skipped = 0;

  for (const row of rows) {
    const status = (row.status ?? "").trim();
    if (!isValid(status)) { skipped++; continue; }

    const skuInduk = (row.skuInduk ?? "").trim();
    const namaVariasi = (row.namaVariasi ?? "").trim();
    const qty = parseInt(row.jumlah) || 0;
    if (!skuInduk || qty <= 0) { skipped++; continue; }

    totalRows++;
    const lookupKey = `${skuInduk.toLowerCase()}|${namaVariasi.toLowerCase()}`;
    const product = mappingLookup.get(lookupKey);

    if (product) {
      const key = product.id;
      const actualQty = qty * product.qtyPerOrder;
      const existing = matched.get(key);
      if (existing) { existing.qty += actualQty; }
      else { matched.set(key, { sku: product.sku, name: product.name, itemName: `${skuInduk} - ${namaVariasi}`, qty: actualQty }); }
    } else {
      const key = lookupKey;
      const existing = unmatchedSet.get(key);
      if (existing) { existing.qty += qty; }
      else { unmatchedSet.set(key, { itemName: `${skuInduk} - ${namaVariasi}`, skuInduk, namaVariasi, qty }); }
    }
  }

  const products = await prisma.product.findMany({
    where: { isActive: true },
    select: { id: true, sku: true, name: true },
  });

  return NextResponse.json({
    totalRows,
    skipped,
    matched: Array.from(matched.values()).sort((a, b) => b.qty - a.qty),
    unmatched: Array.from(unmatchedSet.values()).sort((a, b) => b.qty - a.qty),
    matchedCount: matched.size,
    unmatchedCount: unmatchedSet.size,
    products: products.map((p) => ({ id: p.id, sku: p.sku, name: p.name })),
  });
}

function parseMengantarProducts(desc: string): { name: string; qty: number }[] {
  if (!desc.trim()) return [];
  const segments: string[] = [];
  let remaining = desc;
  while (remaining.length > 0) {
    const match = remaining.match(/\(\d+\s*Pcs\)\s*,\s*/i);
    if (match && match.index !== undefined) {
      const segment = remaining.slice(0, match.index + match[0].trimEnd().length).replace(/,\s*$/, "").trim();
      segments.push(segment);
      remaining = remaining.slice(match.index + match[0].length).trim();
    } else {
      segments.push(remaining.trim());
      break;
    }
  }
  return segments.filter(Boolean).map((s) => {
    const m = s.match(/\((\d+)\s*Pcs\)\s*$/i);
    if (m) return { name: s.slice(0, m.index!).trim(), qty: parseInt(m[1]) };
    return { name: s.trim(), qty: 1 };
  });
}
