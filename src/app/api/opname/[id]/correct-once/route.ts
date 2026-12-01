import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canAccessWarehouse, getAccess } from "@/lib/access";
import { canCorrectOpname } from "@/lib/roles";
import { ONE_TIME_CORRECTION_OPNAME_ID } from "@/lib/opname-correction";
import {
  buildBulkOpnameItemUpdate,
  calculateOpnameCorrection,
  hasExactItemSet,
  OpnameItemsInputError,
  parseOpnameItems,
} from "@/lib/opname-items";
import {
  addInventoryDeltas,
  createAdjustmentMovements,
  upsertStockSnapshots,
} from "@/lib/opname-stock";

export const maxDuration = 60;

class CorrectionAlreadyUsedError extends Error {}

// POST — Koreksi satu kali untuk satu SO insiden yang di-allowlist secara eksplisit.
// Tidak ada endpoint unlock dan tidak ada SO lain yang dapat memakai route ini.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canCorrectOpname(access)) {
      return NextResponse.json({ error: "Koreksi SO hanya dapat dilakukan Super Admin atau Admin Ops" }, { status: 403 });
    }

    const { id } = await params;
    if (id !== ONE_TIME_CORRECTION_OPNAME_ID) {
      return NextResponse.json(
        { error: "SO yang sudah selesai terkunci permanen" },
        { status: 403 }
      );
    }

    const opname = await prisma.stockOpname.findUnique({
      where: { id },
      select: {
        id: true,
        warehouseId: true,
        date: true,
        status: true,
        correctionUsedAt: true,
        items: {
          select: {
            id: true,
            productId: true,
            systemQty: true,
            physicalQty: true,
            difference: true,
          },
        },
      },
    });

    if (!opname || !canAccessWarehouse(access, opname.warehouseId)) {
      return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
    }
    if (opname.status !== "COMPLETED") {
      return NextResponse.json({ error: "SO ini belum selesai" }, { status: 400 });
    }
    if (opname.correctionUsedAt !== null) {
      return NextResponse.json(
        { error: "Kesempatan koreksi SO ini sudah dipakai dan kini terkunci permanen" },
        { status: 409 }
      );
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
        { error: `Seluruh ${opname.items.length} stok fisik wajib terisi sebelum koreksi dikunci` },
        { status: 400 }
      );
    }

    const submittedById = new Map(submittedItems.map((item) => [item.id, item.physicalQty!]));
    const correctedItems = opname.items.map((item) => {
      const physicalQty = submittedById.get(item.id)!;
      const correction = calculateOpnameCorrection(
        item.systemQty,
        item.difference,
        physicalQty
      );
      return {
        ...item,
        oldPhysicalQty: item.physicalQty,
        physicalQty,
        ...correction,
      };
    });
    const changedStockItems = correctedItems.filter((item) => item.inventoryDelta !== 0);
    const usedAt = new Date();

    await prisma.$transaction(async (tx) => {
      // Claim atomik: rollback otomatis jika langkah koreksi mana pun gagal.
      const claimed = await tx.stockOpname.updateMany({
        where: {
          id: ONE_TIME_CORRECTION_OPNAME_ID,
          status: "COMPLETED",
          correctionUsedAt: null,
        },
        data: {
          correctionUsedAt: usedAt,
          correctionUsedBy: access.userId,
        },
      });
      if (claimed.count !== 1) throw new CorrectionAlreadyUsedError();

      await tx.$executeRaw(buildBulkOpnameItemUpdate(id, submittedItems));

      // Terapkan delta terhadap penyesuaian lama, bukan overwrite stok saat ini.
      // Dengan begitu transaksi yang terjadi setelah SO tetap terjaga.
      await addInventoryDeltas(
        tx,
        opname.warehouseId,
        changedStockItems.map((item) => ({
          productId: item.productId,
          quantityDelta: item.inventoryDelta,
        }))
      );
      await upsertStockSnapshots(
        tx,
        opname.warehouseId,
        opname.date,
        changedStockItems.map((item) => ({
          productId: item.productId,
          physicalQty: item.physicalQty,
        }))
      );
      await createAdjustmentMovements(
        tx,
        changedStockItems.map((item) => ({
          productId: item.productId,
          warehouseId: opname.warehouseId,
          userId: access.userId,
          quantity: item.inventoryDelta,
          note: `Koreksi satu kali SO: fisik lama ${item.oldPhysicalQty ?? "belum tercatat"}, fisik koreksi ${item.physicalQty}, delta stok ${item.inventoryDelta > 0 ? "+" : ""}${item.inventoryDelta}`,
          reference: `STOCK_OPNAME_CORRECTION:${id}`,
        }))
      );
    }, {
      timeout: 60_000,
      maxWait: 5_000,
    });

    return NextResponse.json({
      ok: true,
      changedStockCount: changedStockItems.length,
      message: `Koreksi tersimpan. ${changedStockItems.length} stok disesuaikan dan SO dikunci permanen.`,
    });
  } catch (error) {
    if (error instanceof CorrectionAlreadyUsedError) {
      return NextResponse.json(
        { error: "Kesempatan koreksi sudah dipakai oleh proses lain. Muat ulang halaman." },
        { status: 409 }
      );
    }
    console.error("Correct SO once error:", error);
    return NextResponse.json({ error: "Gagal menyimpan koreksi SO" }, { status: 500 });
  }
}
