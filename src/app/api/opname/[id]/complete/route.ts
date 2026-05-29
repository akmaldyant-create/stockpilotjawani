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

    // SO kini mencakup semua produk aktif, jadi tidak wajib semua baris terisi.
    // Baris kosong = dianggap sesuai sistem (tidak diadjust; di-skip oleh loop di bawah).
    // Guard: minimal 1 produk harus diisi supaya SO tidak ter-finalize tanpa hasil.
    const filled = opname.items.filter((i) => i.physicalQty !== null);
    if (filled.length === 0) {
      return NextResponse.json(
        { error: "Belum ada qty fisik yang diisi. Isi minimal 1 produk dulu." },
        { status: 400 }
      );
    }

    const today = new Date();
    const dateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    // Wrap dalam transaction biar atomic — kalau fail di tengah, semua adjustments
    // di-rollback dan SO tetap status DRAFT (bisa retry tanpa risiko double-adjust).
    const adjustedCount = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const item of opname.items) {
        if (item.difference !== null && item.difference !== 0) {
          // Update Inventory to physical qty
          await tx.inventory.upsert({
            where: {
              productId_warehouseId: { productId: item.productId, warehouseId: opname.warehouseId },
            },
            create: { productId: item.productId, warehouseId: opname.warehouseId, quantity: item.physicalQty! },
            update: { quantity: item.physicalQty! },
          });

          // Create StockSnapshot
          await tx.stockSnapshot.upsert({
            where: {
              productId_warehouseId_date: { productId: item.productId, warehouseId: opname.warehouseId, date: dateOnly },
            },
            create: { productId: item.productId, warehouseId: opname.warehouseId, date: dateOnly, quantity: item.physicalQty! },
            update: { quantity: item.physicalQty! },
          });

          // Create StockMovement for audit
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: opname.warehouseId,
              type: "ADJUSTMENT",
              quantity: item.difference,
              note: `Stock Opname: sistem ${item.systemQty}, fisik ${item.physicalQty}, selisih ${item.difference > 0 ? "+" : ""}${item.difference}`,
            },
          });

          count++;
        }
      }

      // Mark SO as completed (di dalam transaction yg sama)
      await tx.stockOpname.update({
        where: { id },
        data: { status: "COMPLETED", completedAt: new Date() },
      });

      return count;
    }, {
      // Beri timeout ample biar bisa handle SO besar (ratusan items × 3 ops per item).
      timeout: 60_000,
      maxWait: 5_000,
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
