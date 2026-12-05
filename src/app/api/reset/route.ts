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
  });
}
