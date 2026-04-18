import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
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

  // Calculate HPP (weighted average) from RECEIVED POs only
  const receivedItems = items.filter((i) => i.purchaseOrder.status === "RECEIVED");

  let hpp = 0;
  let lowestPrice = 0;
  let lastPrice = 0;
  let totalCost = 0;
  let totalQty = 0;

  for (const item of receivedItems) {
    const price = item.adjustedPrice ?? item.buyPrice;
    const qty = item.receivedQty ?? item.quantity;
    totalCost += price * qty;
    totalQty += qty;

    if (lowestPrice === 0 || price < lowestPrice) lowestPrice = price;
  }

  if (totalQty > 0) {
    hpp = totalCost / totalQty;
  }

  if (receivedItems.length > 0) {
    const latest = receivedItems[0];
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
