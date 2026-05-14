import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 15;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const unmappedOnly = searchParams.get("unmappedOnly") === "true";
    const requireMappingOnly = searchParams.get("requireMapping") === "true";

    const storeFilter = requireMappingOnly ? { requireMapping: true } : {};

    const [variants, mappings] = await Promise.all([
      prisma.scalevVariant.findMany({
        where: {
          stores: {
            some: { store: storeFilter },
          },
        },
        include: {
          stores: {
            include: {
              store: {
                select: { id: true, name: true, requireMapping: true },
              },
            },
          },
        },
        orderBy: [{ productName: "asc" }, { variantName: "asc" }],
      }),
      prisma.scalevMapping.findMany({
        select: { itemName: true, productId: true, qtyPerOrder: true, product: { select: { sku: true, name: true } } },
      }),
    ]);

    // Group mappings by lowercased itemName (1 itemName bisa map ke beberapa produk = bundle)
    const mappingsByName = new Map<string, Array<{ productId: string; sku: string; productName: string; qtyPerOrder: number }>>();
    for (const m of mappings) {
      const key = m.itemName.toLowerCase().trim();
      const arr = mappingsByName.get(key) ?? [];
      arr.push({
        productId: m.productId,
        sku: m.product.sku,
        productName: m.product.name,
        qtyPerOrder: m.qtyPerOrder,
      });
      mappingsByName.set(key, arr);
    }

    let result = variants.map((v) => {
      const key = v.variantName.toLowerCase().trim();
      const mappedTo = mappingsByName.get(key) ?? [];
      return {
        id: v.id,
        scalevVariantId: v.scalevVariantId,
        variantName: v.variantName,
        productName: v.productName,
        itemType: v.itemType,
        isMapped: mappedTo.length > 0,
        mappedTo,
        stores: v.stores.map((s) => ({
          id: s.store.id,
          name: s.store.name,
          requireMapping: s.store.requireMapping,
        })),
      };
    });

    if (unmappedOnly) result = result.filter((v) => !v.isMapped);

    const summary = {
      total: result.length,
      mapped: result.filter((v) => v.isMapped).length,
      unmapped: result.filter((v) => !v.isMapped).length,
    };

    return NextResponse.json({ variants: result, summary });
  } catch (error) {
    console.error("GET /api/scalev-variants error:", error);
    return NextResponse.json({ error: "Database error", variants: [], summary: { total: 0, mapped: 0, unmapped: 0 } }, { status: 503 });
  }
}
