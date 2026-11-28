import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canManageMasterData, canViewCost } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(canViewCost);
  if (auth.response) return auth.response;

  const { id } = await params;

  const supplier = await prisma.supplier.findUnique({
    where: { id },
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

  if (!supplier) {
    return NextResponse.json({ error: "Supplier tidak ditemukan" }, { status: 404 });
  }

  // Aggregate SKUs purchased from this supplier
  const skuMap = new Map<string, { sku: string; name: string; category: string | null; totalQty: number; totalSpent: number; lastPrice: number; lastDate: string; orderCount: number }>();

  for (const po of supplier.purchaseOrders) {
    for (const item of po.items) {
      const existing = skuMap.get(item.productId);
      const price = item.adjustedPrice ?? item.buyPrice;
      const qty = item.receivedQty ?? item.quantity;

      if (existing) {
        existing.totalQty += qty;
        existing.totalSpent += price * qty;
        existing.orderCount++;
        // Keep latest price/date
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

  const skus = Array.from(skuMap.values())
    .map((s) => ({ ...s, avgPrice: s.totalQty > 0 ? s.totalSpent / s.totalQty : 0 }))
    .sort((a, b) => b.totalQty - a.totalQty);

  // Raw PO list — ditambah supaya UI tetap bisa nampilin PO meskipun items-nya
  // kosong (ada case PO tanpa item karena user pernah edit-remove items, atau
  // cascade delete dari Product hard-delete).
  const rawPOs = supplier.purchaseOrders.map((po) => ({
    id: po.id,
    poNumber: po.poNumber,
    status: po.status,
    orderDate: po.orderDate.toISOString(),
    receivedDate: po.receivedDate ? po.receivedDate.toISOString() : null,
    totalInvoice: po.totalInvoice,
    itemCount: po.items.length,
  }));

  // Compute average lead time (dalam hari) dari PO yang udah receivedDate-nya ter-isi.
  // Include PO status RECEIVED. PO ORDERED/PAID/CANCELLED dilewati.
  const leadTimes: number[] = [];
  for (const po of supplier.purchaseOrders) {
    if (po.status !== "RECEIVED" || !po.receivedDate) continue;
    const ms = po.receivedDate.getTime() - po.orderDate.getTime();
    const days = ms / (1000 * 60 * 60 * 24);
    if (days >= 0) leadTimes.push(days);
  }
  const avgLeadTimeDays =
    leadTimes.length > 0
      ? leadTimes.reduce((a, b) => a + b, 0) / leadTimes.length
      : null;

  return NextResponse.json({
    ...supplier,
    purchasedSkus: skus,
    purchaseOrdersRaw: rawPOs,
    totalOrders: supplier.purchaseOrders.length,
    avgLeadTimeDays,
    leadTimeSampleCount: leadTimes.length,
  });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    await prisma.supplier.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Gagal menghapus supplier" }, { status: 500 });
  }
}
