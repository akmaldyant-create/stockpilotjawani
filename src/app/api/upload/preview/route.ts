import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 15;

function isValidShopeeStatus(status: string): boolean {
  const lower = status.toLowerCase().trim();
  return Boolean(lower) && !lower.includes("batal");
}

/**
 * Preview upload Shopee — matching only, NO database writes.
 * Memeriksa semua pesanan valid (termasuk "Perlu Dikirim") terhadap ShopeeMapping.
 */
export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const apiAuth = await requireApiAccess("/api/upload/preview", "POST");
    if (apiAuth.response) return apiAuth.response;

    const body = await request.json();
    const { format, rows } = body as { format?: string; rows?: Record<string, string>[] };

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    if (format !== "shopee") {
      return NextResponse.json(
        { error: "Hanya format export pesanan Shopee yang didukung." },
        { status: 400 },
      );
    }

    return await handleShopeePreview(rows);
  } catch (error) {
    console.error("Preview error:", error);
    return NextResponse.json({ error: "Preview gagal" }, { status: 500 });
  }
}

async function handleShopeePreview(rows: Record<string, string>[]) {
  const savedMappings = await prisma.shopeeMapping.findMany({
    include: { product: { select: { id: true, sku: true, name: true } } },
  });
  const mappingLookup = new Map<
    string,
    { id: string; sku: string; name: string; qtyPerOrder: number }[]
  >();
  for (const m of savedMappings) {
    const key = `${m.skuInduk.toLowerCase().trim()}|${m.namaVariasi.toLowerCase().trim()}`;
    const entry = {
      id: m.product.id,
      sku: m.product.sku,
      name: m.product.name,
      qtyPerOrder: m.qtyPerOrder,
    };
    const existing = mappingLookup.get(key);
    if (existing) existing.push(entry);
    else mappingLookup.set(key, [entry]);
  }

  const matched = new Map<string, { sku: string; name: string; itemName: string; qty: number }>();
  const unmatchedSet = new Map<
    string,
    { itemName: string; skuInduk: string; namaVariasi: string; qty: number }
  >();
  let totalRows = 0;
  let skipped = 0;

  for (const row of rows) {
    const status = (row.status ?? "").trim();
    if (!isValidShopeeStatus(status)) {
      skipped++;
      continue;
    }

    const skuInduk = (row.skuInduk ?? "").trim();
    const namaVariasi = (row.namaVariasi ?? "").trim();
    const qty = parseInt(row.jumlah) || 0;
    if (!skuInduk || qty <= 0) {
      skipped++;
      continue;
    }

    totalRows++;
    const lookupKey = `${skuInduk.toLowerCase()}|${namaVariasi.toLowerCase()}`;
    const products = mappingLookup.get(lookupKey);

    if (products && products.length > 0) {
      for (const product of products) {
        const actualQty = qty * product.qtyPerOrder;
        const existing = matched.get(product.id);
        if (existing) {
          existing.qty += actualQty;
        } else {
          matched.set(product.id, {
            sku: product.sku,
            name: product.name,
            itemName: `${skuInduk} - ${namaVariasi}`,
            qty: actualQty,
          });
        }
      }
    } else {
      const existing = unmatchedSet.get(lookupKey);
      if (existing) {
        existing.qty += qty;
      } else {
        unmatchedSet.set(lookupKey, {
          itemName: `${skuInduk} - ${namaVariasi}`,
          skuInduk,
          namaVariasi,
          qty,
        });
      }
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
