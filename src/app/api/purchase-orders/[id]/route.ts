import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordInflow } from "@/lib/stock-mutation";
import { getAccess } from "@/lib/access";
import { can } from "@/lib/permissions";
import {
  canDeletePo,
  canManagePo,
  canPayPo,
  canReceivePo,
  canViewCost,
  isWarehouseScopedRole,
} from "@/lib/roles";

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
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const allowCost = canViewCost(access);
  const allowReceive = can(access, "po.receive");
  const warehouseOnly = isWarehouseScopedRole(access) && !can(access, "warehouse.all");
  if (!allowCost && !allowReceive) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const order = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: {
      ...includeAll,
      supplier: allowCost,
    },
  });

  if (!order) {
    return NextResponse.json({ error: "PO tidak ditemukan" }, { status: 404 });
  }
  if (warehouseOnly && (!access.warehouseId || order.warehouseId !== access.warehouseId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!allowCost) {
    return NextResponse.json({
      ...order,
      supplierId: null,
      supplier: null,
      totalInvoice: null,
      invoiceImageUrl: null,
      paymentProofUrl: null,
      items: order.items.map((it) => ({
        ...it,
        buyPrice: 0,
        adjustedPrice: null,
      })),
    });
  }

  return NextResponse.json(order);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const body = await request.json();
    const { status, totalInvoice, receivedItems, warehouseId, shopeeOrderNo, priceItems, receivedDate: receivedDateInput, trackingNo } = body;

    const current = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: { status: true, source: true, warehouseId: true, paymentProofUrl: true },
    });
    if (!current) return NextResponse.json({ error: "PO tidak ditemukan" }, { status: 404 });

    // Authz per-aksi:
    // - PAID: Super Admin atau Finance
    // - RECEIVED: Super Admin / Admin Ops lintas gudang, atau Staff Gudang khusus gudangnya
    // - Lainnya (ORDERED, CANCELLED, resi, edit harga): Super Admin / Admin Ops
    const allowed = status === "PAID"
      ? canPayPo(access)
      : status === "RECEIVED"
        ? canReceivePo(access, access.warehouseId, current.warehouseId)
        : canManagePo(access);
    if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const canEditFinancials = canManagePo(access);

    if (trackingNo !== undefined && !status) {
      if (!canManagePo(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (current.status !== "PAID" || current.source !== "wa") {
        return NextResponse.json({ error: "Resi hanya untuk PO WA yang sudah dibayar" }, { status: 400 });
      }
      const order = await prisma.purchaseOrder.update({
        where: { id },
        data: { trackingNo: String(trackingNo).trim() || null },
      });
      const { invalidateRopCache } = await import("@/domains/rop/rop-cache");
      const { invalidateInventoryHealthCache } = await import("@/domains/inventory-health/health-cache");
      const { invalidateSidebarAlertsCache } = await import("@/lib/sidebar-alerts");
      invalidateRopCache();
      invalidateInventoryHealthCache();
      invalidateSidebarAlertsCache();
    return NextResponse.json(order);
    }

    // Guard transisi status (alur: PENDING_APPROVAL → APPROVED → ORDERED → PAID → RECEIVED)
    if (status === "ORDERED" && current.status !== "APPROVED") {
      return NextResponse.json({ error: "Hanya PO 'Siap Diorder' yang bisa ditandai diorder" }, { status: 400 });
    }
    if (status === "PAID" && current.status !== "ORDERED") {
      return NextResponse.json({ error: "Hanya PO 'Belum Bayar' yang bisa ditandai dibayar" }, { status: 400 });
    }
    if (status === "PAID" && current.source === "wa" && !current.paymentProofUrl) {
      return NextResponse.json({ error: "Upload bukti bayar dulu untuk PO WA" }, { status: 400 });
    }
    if (status === "RECEIVED" && current.status !== "PAID") {
      return NextResponse.json({ error: "Hanya PO 'Sudah Bayar' yang bisa diterima" }, { status: 400 });
    }
    if (status === "CANCELLED" && current.status === "RECEIVED") {
      return NextResponse.json({ error: "PO yang sudah diterima tidak bisa dibatalkan" }, { status: 400 });
    }

    if (status === "RECEIVED" && Array.isArray(receivedItems)) {
      const existingItems = await prisma.purchaseOrderItem.findMany({
        where: { purchaseOrderId: id },
        select: { id: true, quantity: true },
      });
      const orderedById = new Map(existingItems.map((item) => [item.id, item.quantity]));
      for (const ri of receivedItems) {
        if (!ri || typeof ri.id !== "string" || !orderedById.has(ri.id)) {
          return NextResponse.json({ error: "Item PO tidak ditemukan" }, { status: 400 });
        }
        const ordered = orderedById.get(ri.id)!;
        const receivedQty = parseInt(String(ri.receivedQty));
        const damagedQty = parseInt(String(ri.damagedQty ?? 0));
        if (!Number.isFinite(receivedQty) || receivedQty < 0 || !Number.isFinite(damagedQty) || damagedQty < 0) {
          return NextResponse.json({ error: "Qty bagus dan rusak harus angka ≥ 0" }, { status: 400 });
        }
        if (receivedQty + damagedQty > ordered) {
          return NextResponse.json(
            { error: "Qty bagus + rusak tidak boleh melebihi qty pesan" },
            { status: 400 },
          );
        }
      }
    }

    const data: Record<string, unknown> = {};

    // Save warehouseId if provided (hanya Super Admin / Admin Ops)
    if (warehouseId && canEditFinancials) {
      data.warehouseId = warehouseId;
    }

    // Untuk RECEIVED, hitung target warehouse dulu (perlu validasi sebelum masuk transaction).
    let targetWarehouseId: string | null = null;
    // Tanggal barang SAMPAI (boleh di-backdate ke tanggal sampai sebenarnya; default hari ini).
    // Dipakai utk receivedDate + tanggal recordInflow → HPP point-in-time akurat utk penjualan
    // yang terjadi sejak barang datang, bukan tanggal klik terima.
    let receivedAt = new Date();
    if (status === "RECEIVED") {
      targetWarehouseId = (canEditFinancials ? warehouseId : null) || current.warehouseId || null;
      if (!targetWarehouseId) {
        return NextResponse.json(
          { error: "Gudang tujuan wajib diisi untuk menerima barang" },
          { status: 400 }
        );
      }
      if (receivedDateInput) {
        const d = new Date(receivedDateInput);
        if (!isNaN(d.getTime())) receivedAt = d;
      }
      data.status = "RECEIVED";
      data.receivedDate = receivedAt;
    } else if (status === "ORDERED") {
      // APPROVED → ORDERED: OWNER benar-benar order ke supplier. Shopee wajib No. pesanan.
      if (current.source === "shopee" && !(shopeeOrderNo && String(shopeeOrderNo).trim())) {
        return NextResponse.json(
          { error: "No. Pesanan Shopee wajib diisi untuk menandai diorder" },
          { status: 400 }
        );
      }
      data.status = "ORDERED";
      if (shopeeOrderNo !== undefined) {
        data.shopeeOrderNo = shopeeOrderNo ? String(shopeeOrderNo).trim() : null;
      }
    } else if (status === "PAID") {
      data.status = "PAID";
      data.paidAt = new Date();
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
            data: {
              receivedQty: parseInt(String(ri.receivedQty)),
              damagedQty: parseInt(String(ri.damagedQty ?? 0)) || 0,
            },
          });
        }
      }

      // Step 2: recordInflow untuk semua items kalau RECEIVED
      if (status === "RECEIVED" && targetWarehouseId) {
        const items = await tx.purchaseOrderItem.findMany({
          where: { purchaseOrderId: id },
        });
        for (const item of items) {
          const qty = item.receivedQty ?? item.quantity;
          if (qty > 0) {
            await recordInflow(item.productId, targetWarehouseId, receivedAt, qty, tx);
          }
        }
      }

      // Step 2.5: Update harga beli per item (hanya Super Admin / Admin Ops)
      if (canEditFinancials && Array.isArray(priceItems)) {
        for (const pi of priceItems) {
          if (pi && typeof pi.id === "string") {
            await tx.purchaseOrderItem.update({
              where: { id: pi.id },
              data: { buyPrice: parseFloat(String(pi.buyPrice)) || 0 },
            });
          }
        }
      }

      // Step 3: Calculate adjustedPrice kalau totalInvoice di-set (hanya Super Admin / Admin Ops)
      if (canEditFinancials && totalInvoice !== undefined) {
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

    const { invalidateRopCache } = await import("@/domains/rop/rop-cache");
    const { invalidateInventoryHealthCache } = await import("@/domains/inventory-health/health-cache");
    const { invalidateSidebarAlertsCache } = await import("@/lib/sidebar-alerts");
    invalidateRopCache();
    invalidateInventoryHealthCache();
    invalidateSidebarAlertsCache();
    return NextResponse.json(
      canViewCost(access)
        ? order
        : {
            ...order,
            supplierId: null,
            supplier: null,
            totalInvoice: null,
            invoiceImageUrl: null,
            paymentProofUrl: null,
            items: order.items.map((it) => ({ ...it, buyPrice: 0, adjustedPrice: null })),
          }
    );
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
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canDeletePo(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { id } = await params;
    await prisma.purchaseOrder.delete({ where: { id } });
    const { invalidateRopCache } = await import("@/domains/rop/rop-cache");
    const { invalidateInventoryHealthCache } = await import("@/domains/inventory-health/health-cache");
    const { invalidateSidebarAlertsCache } = await import("@/lib/sidebar-alerts");
    invalidateRopCache();
    invalidateInventoryHealthCache();
    invalidateSidebarAlertsCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete PO error:", error);
    return NextResponse.json({ error: "Gagal hapus PO" }, { status: 500 });
  }
}
