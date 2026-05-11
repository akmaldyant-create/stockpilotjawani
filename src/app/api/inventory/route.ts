import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 10;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const warehouseId = searchParams.get("warehouseId");
    const search = searchParams.get("search") ?? "";
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const where = {
      quantity: { not: 0 },
      ...(warehouseId && warehouseId !== "all" && { warehouseId }),
      product: {
        isActive: true,
        ...(search && {
          OR: [
            { sku: { contains: search, mode: "insensitive" as const } },
            { name: { contains: search, mode: "insensitive" as const } },
          ],
        }),
      },
    };

    // Cuma select kolom yang dipake page (lihat InventoryItem di page.tsx).
    // include: product:true sebelumnya load 15+ kolom — drop description, imageUrl,
    // leadTimeDays, safetyStock, manualHpp, isActive, timestamps. Egress turun ~90%.
    const selectShape = {
      id: true,
      quantity: true,
      product: { select: { id: true, sku: true, name: true, category: true, unit: true } },
      warehouse: { select: { id: true, name: true } },
    } as const;

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(200, parseInt(limitParam ?? "50") || 50));
      const skip = (page - 1) * limit;

      const [inventory, total] = await Promise.all([
        prisma.inventory.findMany({
          where,
          select: selectShape,
          orderBy: { product: { name: "asc" } },
          skip,
          take: limit,
        }),
        prisma.inventory.count({ where }),
      ]);

      return NextResponse.json({ data: inventory, total, page, limit });
    }

    const inventory = await prisma.inventory.findMany({
      where,
      select: selectShape,
      orderBy: { product: { name: "asc" } },
    });

    return NextResponse.json(inventory);
  } catch (error) {
    console.error("Inventory API error:", error);
    return NextResponse.json([], { status: 503 });
  }
}
