import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";

export const maxDuration = 30;

// POST — Finalize SO: update Inventory, create snapshots + movements
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;

    const opname = await prisma.stockOpname.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!opname || !canAccessWarehouse(access, opname.warehouseId)) {
      return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
    }

    if (opname.status === "COMPLETED") {
      return NextResponse.json({ error: "SO sudah diselesaikan" }, { status: 400 });
    }

    // Check all items filled
    const unfilled = opname.items.filter((i) => i.physicalQty === null);
    if (unfilled.length > 0) {
      return NextResponse.json(
        { error: `${unfilled.length} produk belum diisi qty fisik` },
        { status: 400 }
      );
    }

    const today = new Date();
    const dateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    // Process each item with difference
    let adjustedCount = 0;
    for (const item of opname.items) {
      if (item.difference !== null && item.difference !== 0) {
        // Update Inventory to physical qty
        await prisma.inventory.upsert({
          where: {
            productId_warehouseId: { productId: item.productId, warehouseId: opname.warehouseId },
          },
          create: { productId: item.productId, warehouseId: opname.warehouseId, quantity: item.physicalQty! },
          update: { quantity: item.physicalQty! },
        });

        // Create StockSnapshot
        await prisma.stockSnapshot.upsert({
          where: {
            productId_warehouseId_date: { productId: item.productId, warehouseId: opname.warehouseId, date: dateOnly },
          },
          create: { productId: item.productId, warehouseId: opname.warehouseId, date: dateOnly, quantity: item.physicalQty! },
          update: { quantity: item.physicalQty! },
        });

        // Create StockMovement for audit
        await prisma.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: opname.warehouseId,
            type: "ADJUSTMENT",
            quantity: item.difference,
            note: `Stock Opname: sistem ${item.systemQty}, fisik ${item.physicalQty}, selisih ${item.difference > 0 ? "+" : ""}${item.difference}`,
          },
        });

        adjustedCount++;
      }
    }

    // Mark SO as completed
    await prisma.stockOpname.update({
      where: { id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });

    return NextResponse.json({
      ok: true,
      adjustedCount,
      message: `SO selesai. ${adjustedCount} produk disesuaikan.`,
    });
  } catch (error) {
    console.error("Complete SO error:", error);
    return NextResponse.json({ error: "Gagal menyelesaikan SO" }, { status: 500 });
  }
}
