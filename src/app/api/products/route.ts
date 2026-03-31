import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { productSchema } from "@/lib/validators";
import { Prisma } from "@prisma/client";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get("page") ?? "1");
  const limit = parseInt(searchParams.get("limit") ?? "20");
  const search = searchParams.get("search") ?? "";
  const category = searchParams.get("category");

  const where: Prisma.ProductWhereInput = {
    isActive: true,
    ...(search && {
      OR: [
        { sku: { contains: search, mode: "insensitive" as const } },
        { name: { contains: search, mode: "insensitive" as const } },
      ],
    }),
    ...(category && { category }),
  };

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: {
        inventory: {
          include: { warehouse: true },
        },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { updatedAt: "desc" },
    }),
    prisma.product.count({ where }),
  ]);

  return NextResponse.json({
    products,
    total,
    page,
    totalPages: Math.ceil(total / limit),
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const parsed = productSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const existing = await prisma.product.findUnique({
    where: { sku: parsed.data.sku },
  });

  if (existing) {
    return NextResponse.json(
      { error: { sku: ["SKU sudah digunakan"] } },
      { status: 400 }
    );
  }

  const warehouses = await prisma.warehouse.findMany({
    where: { isActive: true },
  });

  const product = await prisma.$transaction(async (tx) => {
    const p = await tx.product.create({
      data: {
        sku: parsed.data.sku,
        name: parsed.data.name,
        category: parsed.data.category || null,
        description: parsed.data.description || null,
        unit: parsed.data.unit,
        imageUrl: parsed.data.imageUrl || null,
        leadTimeDays: parsed.data.leadTimeDays,
        safetyStock: parsed.data.safetyStock,
      },
    });

    await tx.inventory.createMany({
      data: warehouses.map((wh) => ({
        productId: p.id,
        warehouseId: wh.id,
        quantity: 0,
      })),
    });

    return p;
  });

  return NextResponse.json(product, { status: 201 });
}
