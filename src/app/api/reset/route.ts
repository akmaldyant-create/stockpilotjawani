import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { handleDataReset } from "@/lib/data-reset";

export async function POST(request: NextRequest) {
  return handleDataReset(request, {
    getAccess,
    deleteSales: async () => {
      const deleted = await prisma.dailySales.deleteMany();
      return deleted.count;
    },
    resetMutations: async () => {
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

      const deleted = await prisma.stockMutation.deleteMany();
      return deleted.count;
    },
  });
}
