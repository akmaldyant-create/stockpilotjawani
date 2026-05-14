import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listStoresProducts } from "@/lib/scalev-client";

export const maxDuration = 120;

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const store = await prisma.scalevStore.findUnique({ where: { id } });
    if (!store) return NextResponse.json({ error: "Store not found" }, { status: 404 });

    const products = await listStoresProducts(store.scalevStoreId);

    // Flatten produk → list variant + carry parent metadata
    const variants: Array<{
      scalevVariantId: number;
      scalevProductId: number;
      variantName: string;
      productName: string;
      itemType: string;
    }> = [];

    for (const p of products) {
      if (!Array.isArray(p.variants) || p.variants.length === 0) continue;
      for (const v of p.variants) {
        if (!v?.name || typeof v.id !== "number") continue;
        variants.push({
          scalevVariantId: v.id,
          scalevProductId: p.id,
          variantName: v.name,
          productName: p.name ?? p.display ?? "",
          itemType: p.item_type,
        });
      }
    }

    // Upsert variants (sequential — Supabase pooler doesn't love high concurrency)
    const variantDbIds: string[] = [];
    for (const v of variants) {
      const upserted = await prisma.scalevVariant.upsert({
        where: { scalevVariantId: v.scalevVariantId },
        update: {
          scalevProductId: v.scalevProductId,
          variantName: v.variantName,
          productName: v.productName,
          itemType: v.itemType,
          lastSeenAt: new Date(),
        },
        create: {
          scalevVariantId: v.scalevVariantId,
          scalevProductId: v.scalevProductId,
          variantName: v.variantName,
          productName: v.productName,
          itemType: v.itemType,
        },
      });
      variantDbIds.push(upserted.id);
    }

    // Replace junction rows for this store (source of truth = Scalev API)
    await prisma.$transaction([
      prisma.scalevStoreVariant.deleteMany({ where: { storeId: id } }),
      prisma.scalevStoreVariant.createMany({
        data: variantDbIds.map((vid) => ({ storeId: id, variantId: vid })),
        skipDuplicates: true,
      }),
      prisma.scalevStore.update({ where: { id }, data: { lastSyncedAt: new Date() } }),
    ]);

    return NextResponse.json({
      productCount: products.length,
      variantCount: variants.length,
    });
  } catch (error) {
    console.error("POST /api/scalev-stores/[id]/sync-variants error:", error);
    const msg = error instanceof Error ? error.message : "Sync variants failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
