import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { canApprovePo } from "@/lib/roles";

export const maxDuration = 30;

const includeAll = {
  supplier: true,
  warehouse: { select: { id: true, name: true } },
  items: {
    include: {
      product: { select: { id: true, sku: true, name: true, category: true } },
    },
  },
};

type Decision = {
  itemId: string;
  approved: boolean;
  approvedQty?: number | string;
  rejectNote?: string | null;
};

// POST — Finalize approval PO: head advertiser approve/reject tiap SKU.
// Qty terkunci (pesanan sudah di-CO di Shopee) → head advertiser hanya approve/reject, tidak ubah qty.
// Approved → status item APPROVED (qty tetap).
// Rejected → item dihapus (dibuang). PO → ORDERED/"Belum Bayar" (atau CANCELLED kalau semua di-reject).
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canApprovePo(access)) {
      return NextResponse.json({ error: "Hanya Head Advertiser atau Super Admin yang bisa approve" }, { status: 403 });
    }

    const { id } = await params;
    const body = await request.json();
    const decisions: Decision[] = Array.isArray(body?.decisions) ? body.decisions : [];

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!po) return NextResponse.json({ error: "PO tidak ditemukan" }, { status: 404 });
    if (po.status !== "PENDING_APPROVAL") {
      return NextResponse.json({ error: "PO sudah diproses" }, { status: 400 });
    }

    // Validasi: tiap item PO harus punya tepat satu keputusan.
    const decisionByItem = new Map<string, Decision>();
    for (const d of decisions) {
      if (d && typeof d.itemId === "string") decisionByItem.set(d.itemId, d);
    }
    for (const item of po.items) {
      const d = decisionByItem.get(item.id);
      if (!d) {
        return NextResponse.json(
          { error: "Semua SKU harus di-approve atau di-reject dulu" },
          { status: 400 }
        );
      }
    }

    const survivors = po.items.filter((i) => decisionByItem.get(i.id)!.approved);
    const approvedCount = survivors.length;
    // Total invoice di-recompute dari item yang lolos (no-op kalau tidak ada reject;
    // kalau ada reject → total nyusut ke item yang benar-benar disetujui).
    const newTotal = survivors.reduce((s, i) => s + (i.adjustedPrice ?? i.buyPrice) * i.quantity, 0);

    await prisma.$transaction(async (tx) => {
      for (const item of po.items) {
        const d = decisionByItem.get(item.id)!;
        if (d.approved) {
          // Qty terkunci: pakai quantity asli, head advertiser tidak ubah qty.
          await tx.purchaseOrderItem.update({
            where: { id: item.id },
            data: { approvalStatus: "APPROVED", approvedQty: item.quantity },
          });
        } else {
          // Reject = buang item dari PO.
          await tx.purchaseOrderItem.delete({ where: { id: item.id } });
        }
      }

      await tx.purchaseOrder.update({
        where: { id },
        data: {
          // Approve langsung masuk "Belum Bayar" (ORDERED) — alur baru tanpa tahap "Siap Diorder".
          status: approvedCount > 0 ? "ORDERED" : "CANCELLED",
          approvedById: access.userId,
          approvedAt: new Date(),
          ...(approvedCount > 0 ? { totalInvoice: newTotal } : {}),
        },
      });
    }, { timeout: 60_000, maxWait: 5_000 });

    const order = await prisma.purchaseOrder.findUnique({ where: { id }, include: includeAll });
    const { invalidateRopCache } = await import("@/domains/rop/rop-cache");
    const { invalidateInventoryHealthCache } = await import("@/domains/inventory-health/health-cache");
    const { invalidateSidebarAlertsCache } = await import("@/lib/sidebar-alerts");
    invalidateRopCache();
    invalidateInventoryHealthCache();
    invalidateSidebarAlertsCache();
    return NextResponse.json({
      ok: true,
      approvedCount,
      status: approvedCount > 0 ? "ORDERED" : "CANCELLED",
      message: approvedCount > 0
        ? `Approval selesai — ${approvedCount} SKU disetujui, masuk Belum Bayar`
        : "Semua SKU ditolak — PO dibatalkan",
      order,
    });
  } catch (error) {
    console.error("Approve PO error:", error);
    return NextResponse.json({ error: "Gagal memproses approval" }, { status: 500 });
  }
}
