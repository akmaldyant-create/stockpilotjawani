import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { flushPendingScalevSalesForItem } from "@/lib/upload-helpers";

export const maxDuration = 30;

// GET: List all mappings (with optional pagination)
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const include = { product: { select: { sku: true, name: true } } };

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "100") || 100));
      const skip = (page - 1) * limit;

      const [mappings, total] = await Promise.all([
        prisma.scalevMapping.findMany({
          include,
          orderBy: { itemName: "asc" },
          skip,
          take: limit,
        }),
        prisma.scalevMapping.count(),
      ]);

      return NextResponse.json({ data: mappings, total, page, limit });
    }

    const mappings = await prisma.scalevMapping.findMany({
      include,
      orderBy: { itemName: "asc" },
    });
    return NextResponse.json(mappings);
  } catch (error) {
    console.error("Mapping GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

// POST: Create or bulk-create mappings (supports multiple products per item)
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // Bulk create: { mappings: [{ itemName, productId, qtyPerOrder?, scalevVariantUniqueId? }] }
    if (Array.isArray(body.mappings)) {
      let created = 0;
      const flushKeys = new Map<string, { itemName: string; scalevVariantUniqueId: string | null }>();

      for (const m of body.mappings) {
        if (!m.itemName || !m.productId) continue;
        const scalevVariantUniqueId =
          typeof m.scalevVariantUniqueId === "string" && m.scalevVariantUniqueId.trim()
            ? m.scalevVariantUniqueId.trim()
            : null;

        await prisma.scalevMapping.upsert({
          where: { itemName_productId: { itemName: m.itemName, productId: m.productId } },
          create: {
            itemName: m.itemName,
            productId: m.productId,
            qtyPerOrder: m.qtyPerOrder ?? 1,
            scalevVariantUniqueId,
          },
          update: {
            qtyPerOrder: m.qtyPerOrder ?? 1,
            ...(scalevVariantUniqueId ? { scalevVariantUniqueId } : {}),
          },
        });
        created++;
        const flushKey = `${scalevVariantUniqueId ?? ""}|${String(m.itemName).toLowerCase().trim()}`;
        flushKeys.set(flushKey, { itemName: m.itemName, scalevVariantUniqueId });
      }

      // Auto-flush parking lot rows for newly mapped items.
      let flushed = 0;
      for (const key of flushKeys.values()) {
        flushed += await flushPendingScalevSalesForItem(key.itemName, key.scalevVariantUniqueId);
      }

      return NextResponse.json({ created, total: body.mappings.length, flushed });
    }

    // Single create: { itemName, productId, qtyPerOrder, scalevVariantUniqueId? }
    if (body.itemName && body.productId) {
      const qtyPerOrder = parseInt(body.qtyPerOrder) || 1;
      const scalevVariantUniqueId =
        typeof body.scalevVariantUniqueId === "string" && body.scalevVariantUniqueId.trim()
          ? body.scalevVariantUniqueId.trim()
          : null;
      const mapping = await prisma.scalevMapping.upsert({
        where: { itemName_productId: { itemName: body.itemName, productId: body.productId } },
        create: {
          itemName: body.itemName,
          productId: body.productId,
          qtyPerOrder,
          scalevVariantUniqueId,
        },
        update: {
          qtyPerOrder,
          ...(scalevVariantUniqueId ? { scalevVariantUniqueId } : {}),
        },
        include: { product: { select: { sku: true, name: true } } },
      });
      const flushed = await flushPendingScalevSalesForItem(body.itemName, scalevVariantUniqueId);
      return NextResponse.json({ ...mapping, flushed });
    }

    return NextResponse.json({ error: "itemName dan productId wajib" }, { status: 400 });
  } catch (error) {
    console.error("Mapping POST error:", error);
    return NextResponse.json(
      { error: "Gagal menyimpan mapping" },
      { status: 500 }
    );
  }
}
