import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canViewCost } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { summarizeReceived } from "@/lib/supplier-performance";

export async function GET() {
  try {
    const auth = await requireRole(canViewCost);
    if (auth.response) return auth.response;

    const suppliers = await prisma.supplier.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        contact: true,
        shopeeUrl: true,
        note: true,
        purchaseOrders: {
          where: { status: "RECEIVED" },
          select: {
            id: true,
            poNumber: true,
            orderDate: true,
            receivedDate: true,
            items: {
              select: {
                quantity: true,
                receivedQty: true,
                damagedQty: true,
                product: { select: { sku: true, name: true } },
              },
            },
          },
        },
      },
    });

    const rows = suppliers.map((supplier) => {
      const stats = summarizeReceived(
        supplier.purchaseOrders.map((po) => ({
          id: po.id,
          poNumber: po.poNumber,
          orderDate: po.orderDate,
          receivedDate: po.receivedDate,
          items: po.items.map((item) => ({
            quantity: item.quantity,
            receivedQty: item.receivedQty,
            damagedQty: item.damagedQty,
            sku: item.product.sku,
            name: item.product.name,
          })),
        })),
      );
      return {
        id: supplier.id,
        name: supplier.name,
        contact: supplier.contact,
        shopeeUrl: supplier.shopeeUrl,
        note: supplier.note,
        ...stats,
      };
    });

    return NextResponse.json(rows);
  } catch (error) {
    console.error("suppliers/performance GET error:", error);
    return NextResponse.json({ error: "Gagal memuat performa supplier" }, { status: 500 });
  }
}
