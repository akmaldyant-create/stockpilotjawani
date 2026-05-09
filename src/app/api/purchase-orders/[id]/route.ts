import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordInflow } from "@/lib/stock-mutation";

const includeAll = {
  supplier: true,
  warehouse: { select: { id: true, name: true } },
  items: {
    include: {
      product: { select: { id: true, sku: true, name: true, category: true } },
    },
  },
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const order = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: includeAll,
  });

  if (!order) {
    return NextResponse.json({ error: "PO tidak ditemukan" }, { status: 404 });
  }

  return NextResponse.json(order);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { status, totalInvoice, receivedItems, warehouseId } = body;

    const data: Record<string, unknown> = {};

    // Save warehouseId if provided
    if (warehouseId) {
      data.warehouseId = warehouseId;
    }

    // Untuk RECEIVED, hitung target warehouse dulu (perlu validasi sebelum masuk transaction).
    let targetWarehouseId: string | null = null;
    if (status === "RECEIVED") {
      targetWarehouseId = warehouseId || (await prisma.purchaseOrder.findUnique({
        where: { id },
        select: { warehouseId: true },
      }))?.warehouseId || null;
      if (!targetWarehouseId) {
        return NextResponse.json(
          { error: "Gudang tujuan wajib diisi untuk menerima barang" },
          { status: 400 }
        );
      }
      data.status = "RECEIVED";
      data.receivedDate = new Date();
    } else if (status === "PAID") {
      data.status = "PAID";
    } else if (status === "CANCELLED") {
      data.status = "CANCELLED";
    }

    // Wrap multi-step writes dalam transaction:
    //  1. Update receivedQty per item (kalau ada)
    //  2. recordInflow per item (atomic dengan PO update)
    //  3. Hitung adjustedPrice per item (kalau ada totalInvoice)
    //  4. Update PO status + data lainnya
    // Kalau gagal di tengah, semuanya di-rollback — tidak ada partial inflow.
    const order = await prisma.$transaction(async (tx) => {
      // Step 1: Update receivedQty per item kalau RECEIVED
      if (status === "RECEIVED" && Array.isArray(receivedItems)) {
        for (const ri of receivedItems) {
          await tx.purchaseOrderItem.update({
            where: { id: ri.id },
            data: { receivedQty: parseInt(String(ri.receivedQty)) },
          });
        }
      }

      // Step 2: recordInflow untuk semua items kalau RECEIVED
      if (status === "RECEIVED" && targetWarehouseId) {
        const items = await tx.purchaseOrderItem.findMany({
          where: { purchaseOrderId: id },
        });
        const today = new Date();
        for (const item of items) {
          const qty = item.receivedQty ?? item.quantity;
          if (qty > 0) {
            await recordInflow(item.productId, targetWarehouseId, today, qty, tx);
          }
        }
      }

      // Step 3: Calculate adjustedPrice kalau totalInvoice di-set
      if (totalInvoice !== undefined) {
        const invoiceAmount = parseFloat(String(totalInvoice));
        data.totalInvoice = invoiceAmount;

        const currentItems = await tx.purchaseOrderItem.findMany({
          where: { purchaseOrderId: id },
        });
        const totalBuy = currentItems.reduce((s, i) => s + i.buyPrice * i.quantity, 0);
        if (totalBuy > 0) {
          const selisih = invoiceAmount - totalBuy;
          for (const item of currentItems) {
            const proportion = (item.buyPrice * item.quantity) / totalBuy;
            const adjustedPrice = item.buyPrice + (selisih * proportion) / item.quantity;
            await tx.purchaseOrderItem.update({
              where: { id: item.id },
              data: { adjustedPrice },
            });
          }
        }
      }

      // Step 4: Update PO parent
      return tx.purchaseOrder.update({
        where: { id },
        data,
        include: includeAll,
      });
    }, {
      timeout: 60_000,
      maxWait: 5_000,
    });

    return NextResponse.json(order);
  } catch (error) {
    console.error("Update PO error:", error);
    return NextResponse.json({ error: "Gagal update PO" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    await prisma.purchaseOrder.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete PO error:", error);
    return NextResponse.json({ error: "Gagal hapus PO" }, { status: 500 });
  }
}
