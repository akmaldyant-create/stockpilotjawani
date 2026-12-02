import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";
import { canManageOpname } from "@/lib/roles";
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
import { prepareSavedOpnameItems, SavedOpnameIncompleteError } from "@/lib/opname-pagination";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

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
    if (!canManageOpname(access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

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
    const useSaved = body.useSaved === true;
    let submittedItems: ReturnType<typeof parseOpnameItems> = [];
    if (!useSaved) {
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
    }

    const completedAt = new Date();
    let adjustedCount = 0;
    let finalItemCount = 0;

    await prisma.$transaction(async (tx) => {
      // Klaim status lebih dulu. Jika ada request finalisasi kedua, hanya satu yang menang.
      const claimed = await tx.stockOpname.updateMany({
        where: { id, status: "DRAFT" },
        data: { status: "COMPLETED", completedAt },
      });
      if (claimed.count !== 1) throw new OpnameAlreadyCompletedError();

      if (!useSaved) {
        await tx.$executeRaw(buildBulkOpnameItemUpdate(id, submittedItems));
      }

      // Selalu baca seluruh nilai tersimpan setelah status berhasil diklaim. Untuk mode
      // useSaved, ini memastikan halaman lain tidak dianggap kosong/terlewat dan klaim
      // status ikut rollback bila masih ada nilai null.
      const storedItems = await tx.stockOpnameItem.findMany({
        where: { opnameId: id },
        select: { id: true, productId: true, systemQty: true, physicalQty: true },
      });
      const { finalItems, adjustedItems } = prepareSavedOpnameItems(storedItems);
      adjustedCount = adjustedItems.length;
      finalItemCount = finalItems.length;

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

    invalidateRopCache();
    invalidateSidebarAlertsCache();
    return NextResponse.json({
      ok: true,
      adjustedCount,
      message: `SO selesai. ${adjustedCount} produk disesuaikan dan seluruh ${finalItemCount} stok fisik tersimpan.`,
    });
  } catch (error) {
    if (error instanceof SavedOpnameIncompleteError) {
      return NextResponse.json(
        { error: `${error.missingCount} produk belum diisi. Lengkapi semuanya sebelum SO diselesaikan.` },
        { status: 400 }
      );
    }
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
