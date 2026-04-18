import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 10;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get("page") ?? "1");
    const limit = parseInt(searchParams.get("limit") ?? "50");
    const warehouseId = searchParams.get("warehouseId");
    const productId = searchParams.get("productId");
    const type = searchParams.get("type");

    const where = {
      ...(warehouseId && warehouseId !== "all" && { warehouseId }),
      ...(productId && { productId }),
      ...(type && type !== "all" && { type: type as "IN" | "OUT" | "ADJUSTMENT" | "IMPORT" | "SNAPSHOT" }),
    };

    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        include: {
          product: { select: { sku: true, name: true } },
          warehouse: { select: { name: true } },
          user: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.stockMovement.count({ where }),
    ]);

    return NextResponse.json({
      movements,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Stock movements API error:", error);
    return NextResponse.json(
      { movements: [], total: 0, page: 1, totalPages: 0 },
      { status: 503 }
    );
  }
}
