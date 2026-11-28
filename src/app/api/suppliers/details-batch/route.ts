import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canViewCost } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

// Bulk endpoint: return detail (purchasedSkus, rawPOs, avgLeadTime) untuk SEMUA
// supplier dalam satu query. Menggantikan N+1 pattern di UI Supplier tab.
//
// Response shape: Record<supplierId, SupplierDetailPayload>
//
// Kalau nanti volume jadi sangat besar (>500 supplier dengan puluhan PO masing-masing),
// pertimbangkan pagination atau denormalize avgLeadTime ke kolom Supplier.
export async function GET() {
  const auth = await requireRole(canViewCost);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/suppliers/details-batch", "GET");
    if (auth.response) return auth.response;
    const suppliers = await prisma.supplier.findMany({
      orderBy: { name: "asc" },
      include: {
        purchaseOrders: {
          include: {
            items: {
              include: {
                product: { select: { sku: true, name: true, category: true } },
              },
            },
          },
          orderBy: { orderDate: "desc" },
        },
      },
    });

    const result: Record<
      string,
      {
        purchasedSkus: Array<{
          sku: string;
          name: string;
          category: string | null;
          totalQty: number;
          avgPrice: number;
          lastPrice: number;
          lastDate: string;
          orderCount: number;
        }>;
        purchaseOrdersRaw: Array<{
          id: string;
          poNumber: string;
          status: string;
          orderDate: string;
          receivedDate: string | null;
          totalInvoice: number | null;
          itemCount: number;
        }>;
        avgLeadTimeDays: number | null;
        leadTimeSampleCount: number;
        totalOrders: number;
      }
    > = {};

    for (const supplier of suppliers) {
      // Aggregate SKUs
      const skuMap = new Map<
        string,
        {
          sku: string;
          name: string;
          category: string | null;
          totalQty: number;
          totalSpent: number;
          lastPrice: number;
          lastDate: string;
          orderCount: number;
        }
      >();

      for (const po of supplier.purchaseOrders) {
        for (const item of po.items) {
          const existing = skuMap.get(item.productId);
          const price = item.adjustedPrice ?? item.buyPrice;
          const qty = item.receivedQty ?? item.quantity;

          if (existing) {
            existing.totalQty += qty;
            existing.totalSpent += price * qty;
            existing.orderCount++;
            if (po.orderDate.toISOString() > existing.lastDate) {
              existing.lastPrice = price;
              existing.lastDate = po.orderDate.toISOString();
            }
          } else {
            skuMap.set(item.productId, {
              sku: item.product.sku,
              name: item.product.name,
              category: item.product.category,
              totalQty: qty,
              totalSpent: price * qty,
              lastPrice: price,
              lastDate: po.orderDate.toISOString(),
              orderCount: 1,
            });
          }
        }
      }

      const purchasedSkus = Array.from(skuMap.values())
        .map((s) => ({
          sku: s.sku,
          name: s.name,
          category: s.category,
          totalQty: s.totalQty,
          avgPrice: s.totalQty > 0 ? s.totalSpent / s.totalQty : 0,
          lastPrice: s.lastPrice,
          lastDate: s.lastDate,
          orderCount: s.orderCount,
        }))
        .sort((a, b) => b.totalQty - a.totalQty);

      // Raw PO list
      const purchaseOrdersRaw = supplier.purchaseOrders.map((po) => ({
        id: po.id,
        poNumber: po.poNumber,
        status: po.status,
        orderDate: po.orderDate.toISOString(),
        receivedDate: po.receivedDate ? po.receivedDate.toISOString() : null,
        totalInvoice: po.totalInvoice,
        itemCount: po.items.length,
      }));

      // Average lead time from RECEIVED POs
      const leadTimes: number[] = [];
      for (const po of supplier.purchaseOrders) {
        if (po.status !== "RECEIVED" || !po.receivedDate) continue;
        const days =
          (po.receivedDate.getTime() - po.orderDate.getTime()) / (1000 * 60 * 60 * 24);
        if (days >= 0) leadTimes.push(days);
      }
      const avgLeadTimeDays =
        leadTimes.length > 0
          ? leadTimes.reduce((a, b) => a + b, 0) / leadTimes.length
          : null;

      result[supplier.id] = {
        purchasedSkus,
        purchaseOrdersRaw,
        avgLeadTimeDays,
        leadTimeSampleCount: leadTimes.length,
        totalOrders: supplier.purchaseOrders.length,
      };
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("suppliers/details-batch GET error:", error);
    return NextResponse.json({}, { status: 503 });
  }
}
