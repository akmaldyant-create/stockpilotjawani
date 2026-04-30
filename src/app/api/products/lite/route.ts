import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 10;
export const revalidate = 60; // cache 60 detik

// Endpoint ringan: cuma return id, sku, name, isActive untuk dropdown / mapping picker.
// Egress jauh lebih kecil dibanding /api/products yang nge-pull HPP + totalStock per row.
export async function GET() {
  try {
    const products = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        id: true,
        sku: true,
        name: true,
        category: true,
      },
      orderBy: { name: "asc" },
    });
    return NextResponse.json(products);
  } catch (error) {
    console.error("Products lite error:", error);
    return NextResponse.json([], { status: 500 });
  }
}
