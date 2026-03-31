import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const warehouseId = searchParams.get("warehouseId");
  const search = searchParams.get("search") ?? "";

  const inventory = await prisma.inventory.findMany({
    where: {
      ...(warehouseId && { warehouseId }),
      product: {
        isActive: true,
        ...(search && {
          OR: [
            { sku: { contains: search, mode: "insensitive" as const } },
            { name: { contains: search, mode: "insensitive" as const } },
          ],
        }),
      },
    },
    include: {
      product: true,
      warehouse: true,
    },
    orderBy: { product: { name: "asc" } },
  });

  return NextResponse.json(inventory);
}
