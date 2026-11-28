import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { canViewCost } from "@/lib/roles";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canViewCost(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const items = await prisma.purchaseOrderItem.findMany({
    where: { productId: id },
    include: {
      purchaseOrder: {
        select: {
          poNumber: true,
          source: true,
          status: true,
          orderDate: true,
          receivedDate: true,
          supplier: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { purchaseOrder: { orderDate: "desc" } },
  });

  // Calculate HPP (weighted average): prefer RECEIVED POs;
  // fallback to non-CANCELLED if product has no RECEIVED yet (better than 0)
  const receivedItems = items.filter((i) => i.purchaseOrder.status === "RECEIVED");
  const nonCancelledItems = items.filter((i) => i.purchaseOrder.status !== "CANCELLED");
  const sourceItems = receivedItems.length > 0 ? receivedItems : nonCancelledItems;

  let hpp = 0;
  let lowestPrice = 0;
  let lastPrice = 0;
  let totalCost = 0;
  let totalQty = 0;

  for (const item of sourceItems) {
    const price = item.adjustedPrice ?? item.buyPrice;
    const qty = item.receivedQty ?? item.quantity;
    totalCost += price * qty;
    totalQty += qty;

    if (lowestPrice === 0 || price < lowestPrice) lowestPrice = price;
  }

  if (totalQty > 0) {
    hpp = totalCost / totalQty;
  }

  if (sourceItems.length > 0) {
    const latest = sourceItems[0];
    lastPrice = latest.adjustedPrice ?? latest.buyPrice;
  }

  const history = items.map((item) => ({
    id: item.id,
    poNumber: item.purchaseOrder.poNumber,
    date: item.purchaseOrder.orderDate,
    receivedDate: item.purchaseOrder.receivedDate,
    source: item.purchaseOrder.source,
    status: item.purchaseOrder.status,
    supplier: item.purchaseOrder.supplier?.name ?? "-",
    quantity: item.quantity,
    receivedQty: item.receivedQty,
    buyPrice: item.buyPrice,
    adjustedPrice: item.adjustedPrice,
  }));

  return NextResponse.json({
    hpp: Math.round(hpp),
    lowestPrice: Math.round(lowestPrice),
    lastPrice: Math.round(lastPrice),
    totalPurchased: totalQty,
    history,
  });
}
