import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getAccess } from "@/lib/access";
import { canDeleteTransfer, canManageTransfers, isOpsOrAbove, isOwnWarehouseOperator } from "@/lib/roles";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

const includeAll = {
  fromWarehouse: { select: { id: true, name: true } },
  toWarehouse: { select: { id: true, name: true } },
  createdBy: { select: { name: true } },
  receivedBy: { select: { name: true } },
  items: { include: { product: { select: { id: true, sku: true, name: true } } } },
} satisfies Prisma.StockTransferInclude;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canManageTransfers(access)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const transfer = await prisma.stockTransfer.findUnique({ where: { id }, include: includeAll });
  if (!transfer) return NextResponse.json({ error: "Transfer tidak ditemukan" }, { status: 404 });

  // STAFF cuma boleh lihat transfer yang menyangkut gudangnya.
  if (
    isOwnWarehouseOperator(access, "transfer.manage") &&
    access.warehouseId !== transfer.fromWarehouseId &&
    access.warehouseId !== transfer.toWarehouseId
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json(transfer);
}

// Aksi transfer: { action: "receive", receivedItems: [{id, receivedQty}] } | { action: "cancel" }
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const body = await request.json();
    const action = body.action as string;

    const current = await prisma.stockTransfer.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!current) return NextResponse.json({ error: "Transfer tidak ditemukan" }, { status: 404 });

    if (action === "receive") {
      // Authz: Super Admin / Admin Ops atau STAFF gudang tujuan.
      const allowed =
        isOpsOrAbove(access) ||
        (isOwnWarehouseOperator(access, "transfer.manage") && access.warehouseId === current.toWarehouseId);
      if (!allowed) {
        return NextResponse.json(
          { error: "Hanya gudang tujuan, Super Admin, atau Admin Ops yang bisa menerima transfer ini" },
          { status: 403 }
        );
      }
      if (current.status !== "IN_TRANSIT") {
        return NextResponse.json(
          { error: "Transfer ini sudah tidak dalam perjalanan" },
          { status: 400 }
        );
      }

      // Peta qty aktual per item. Item yang tidak dikirim → default = sentQty (dianggap utuh).
      const qtyById = new Map<string, number>();
      const receivedItems = Array.isArray(body.receivedItems) ? body.receivedItems : [];
      for (const ri of receivedItems) {
        const q = parseInt(String(ri.receivedQty));
        if (isNaN(q) || q < 0) {
          return NextResponse.json({ error: "Qty diterima tidak valid (harus ≥ 0)" }, { status: 400 });
        }
        qtyById.set(String(ri.id), q);
      }

      const receivedAt = new Date();
      const updated = await prisma.$transaction(async (tx) => {
        for (const item of current.items) {
          const rq = qtyById.has(item.id) ? qtyById.get(item.id)! : item.sentQty;
          await tx.stockTransferItem.update({ where: { id: item.id }, data: { receivedQty: rq } });
          // Tambah stok gudang tujuan — TANPA StockMutation (bukan HPP masuk, cuma pindah lokasi).
          if (rq > 0) {
            await tx.inventory.upsert({
              where: {
                productId_warehouseId: {
                  productId: item.productId,
                  warehouseId: current.toWarehouseId,
                },
              },
              create: { productId: item.productId, warehouseId: current.toWarehouseId, quantity: rq },
              update: { quantity: { increment: rq } },
            });
          }
        }
        return tx.stockTransfer.update({
          where: { id },
          data: { status: "RECEIVED", receivedAt, receivedById: access.userId },
          include: includeAll,
        });
      });

      invalidateRopCache();
      invalidateSidebarAlertsCache();
      return NextResponse.json(updated);
    }

    if (action === "cancel") {
      // Authz: Super Admin / Admin Ops atau STAFF gudang asal.
      const allowed =
        isOpsOrAbove(access) ||
        (isOwnWarehouseOperator(access, "transfer.manage") && access.warehouseId === current.fromWarehouseId);
      if (!allowed) {
        return NextResponse.json(
          { error: "Hanya gudang asal, Super Admin, atau Admin Ops yang bisa membatalkan transfer ini" },
          { status: 403 }
        );
      }
      if (current.status !== "IN_TRANSIT") {
        return NextResponse.json(
          { error: "Hanya transfer yang masih dalam perjalanan yang bisa dibatalkan" },
          { status: 400 }
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        // Kembalikan stok yang sempat dikurangi ke gudang asal.
        for (const item of current.items) {
          if (item.sentQty > 0) {
            await tx.inventory.upsert({
              where: {
                productId_warehouseId: {
                  productId: item.productId,
                  warehouseId: current.fromWarehouseId,
                },
              },
              create: {
                productId: item.productId,
                warehouseId: current.fromWarehouseId,
                quantity: item.sentQty,
              },
              update: { quantity: { increment: item.sentQty } },
            });
          }
        }
        return tx.stockTransfer.update({
          where: { id },
          data: { status: "CANCELLED" },
          include: includeAll,
        });
      });

      invalidateRopCache();
      invalidateSidebarAlertsCache();
      return NextResponse.json(updated);
    }

    return NextResponse.json({ error: "Aksi tidak dikenal" }, { status: 400 });
  } catch (error) {
    console.error("Update transfer error:", error);
    return NextResponse.json({ error: "Gagal memproses transfer" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canDeleteTransfer(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { id } = await params;
    const t = await prisma.stockTransfer.findUnique({ where: { id }, select: { status: true } });
    if (!t) return NextResponse.json({ error: "Transfer tidak ditemukan" }, { status: 404 });
    // Cuma transfer yang DIBATALKAN yang boleh dihapus permanen — biar riwayat stok yang
    // sudah bergerak (dikirim/diterima) tidak hilang jejaknya.
    if (t.status !== "CANCELLED") {
      return NextResponse.json(
        { error: "Hanya transfer yang dibatalkan yang bisa dihapus permanen" },
        { status: 400 }
      );
    }
    await prisma.stockTransfer.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete transfer error:", error);
    return NextResponse.json({ error: "Gagal menghapus transfer" }, { status: 500 });
  }
}
