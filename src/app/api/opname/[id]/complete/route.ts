import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";
import {
  buildBulkOpnameItemUpdate,
  hasExactItemSet,
  OpnameItemsInputError,
  parseOpnameItems,
} from "@/lib/opname-items";
import {
  createAdjustmentMovements,
  setInventoryQuantities,
  upsertStockSnapshots,
} from "@/lib/opname-stock";

export const maxDuration = 60;

class OpnameAlreadyCompletedError extends Error {}

// POST — Simpan seluruh qty fisik dan finalisasi dalam satu transaksi atomik.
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
      select: {
        id: true,
        warehouseId: true,
        date: true,
        status: true,
        items: {
          select: { id: true, productId: true, systemQty: true },
        },
      },
    });

    if (!opname || !canAccessWarehouse(access, opname.warehouseId)) {
      return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
    }
    if (opname.status !== "DRAFT") {
      return NextResponse.json({ error: "SO sudah diselesaikan dan terkunci" }, { status: 409 });
    }

    const body = await request.json();
    let submittedItems;
    try {
      submittedItems = parseOpnameItems(body.items, { requirePhysicalQty: true });
    } catch (error) {
      if (error instanceof OpnameItemsInputError) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }

    if (!hasExactItemSet(submittedItems, opname.items.map((item) => item.id))) {
      return NextResponse.json(
        { error: `Semua ${opname.items.length} produk wajib diisi sebelum SO diselesaikan` },
        { status: 400 }
      );
    }

    const submittedById = new Map(submittedItems.map((item) => [item.id, item.physicalQty!]));
    const finalItems = opname.items.map((item) => {
      const physicalQty = submittedById.get(item.id)!;
      return {
        ...item,
        physicalQty,
        difference: physicalQty - item.systemQty,
      };
    });
    const adjustedItems = finalItems.filter((item) => item.difference !== 0);
    const completedAt = new Date();

    await prisma.$transaction(async (tx) => {
      // Klaim status lebih dulu. Jika ada request finalisasi kedua, hanya satu yang menang.
      const claimed = await tx.stockOpname.updateMany({
        where: { id, status: "DRAFT" },
        data: { status: "COMPLETED", completedAt },
      });
      if (claimed.count !== 1) throw new OpnameAlreadyCompletedError();

      await tx.$executeRaw(buildBulkOpnameItemUpdate(id, submittedItems));

      await setInventoryQuantities(
        tx,
        opname.warehouseId,
        adjustedItems.map((item) => ({
          productId: item.productId,
          physicalQty: item.physicalQty,
        }))
      );
      await upsertStockSnapshots(
        tx,
        opname.warehouseId,
        opname.date,
        adjustedItems.map((item) => ({
          productId: item.productId,
          physicalQty: item.physicalQty,
        }))
      );
      await createAdjustmentMovements(
        tx,
        adjustedItems.map((item) => ({
          productId: item.productId,
          warehouseId: opname.warehouseId,
          userId: access.userId,
          quantity: item.difference,
          note: `Stock Opname: sistem ${item.systemQty}, fisik ${item.physicalQty}, selisih ${item.difference > 0 ? "+" : ""}${item.difference}`,
          reference: `STOCK_OPNAME:${id}`,
        }))
      );
    }, {
      timeout: 60_000,
      maxWait: 5_000,
    });

    return NextResponse.json({
      ok: true,
      adjustedCount: adjustedItems.length,
      message: `SO selesai. ${adjustedItems.length} produk disesuaikan dan seluruh ${finalItems.length} stok fisik tersimpan.`,
    });
  } catch (error) {
    if (error instanceof OpnameAlreadyCompletedError) {
      return NextResponse.json(
        { error: "SO sudah diselesaikan oleh proses lain. Muat ulang halaman." },
        { status: 409 }
      );
    }
    console.error("Complete SO error:", error);
    return NextResponse.json({ error: "Gagal menyelesaikan SO" }, { status: 500 });
  }
}
