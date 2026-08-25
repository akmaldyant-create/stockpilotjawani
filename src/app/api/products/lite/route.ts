import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";

export const maxDuration = 10;
export const dynamic = "force-dynamic"; // endpoint ber-session tidak boleh diprerender/cache lintas user

// Endpoint ringan: cuma return id, sku, name, isActive untuk dropdown / mapping picker.
// Egress jauh lebih kecil dibanding /api/products yang nge-pull HPP + totalStock per row.
export async function GET() {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (access.role === "STOCK_VIEWER") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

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
