import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { type } = body; // "sales" | "mutations"

    if (type === "sales") {
      // Reset all DailySales
      const deleted = await prisma.dailySales.deleteMany();
      return NextResponse.json({
        ok: true,
        message: `${deleted.count} data sales dihapus`,
        count: deleted.count,
      });
    }

    if (type === "mutations") {
      // 1. Restore inventory from outflows before deleting
      const mutations = await prisma.stockMutation.findMany({
        where: { outQty: { gt: 0 } },
      });

      for (const mut of mutations) {
        await prisma.inventory.upsert({
          where: { productId_warehouseId: { productId: mut.productId, warehouseId: mut.warehouseId } },
          create: { productId: mut.productId, warehouseId: mut.warehouseId, quantity: mut.outQty },
          update: { quantity: { increment: mut.outQty } },
        });
      }

      // 2. Delete all StockMutation
      const deleted = await prisma.stockMutation.deleteMany();

      return NextResponse.json({
        ok: true,
        message: `${deleted.count} mutasi dihapus, inventory dikembalikan`,
        count: deleted.count,
      });
    }

    return NextResponse.json({ error: "Type harus 'sales' atau 'mutations'" }, { status: 400 });
  } catch (error) {
    console.error("Reset error:", error);
    return NextResponse.json({ error: "Reset gagal" }, { status: 500 });
  }
}
