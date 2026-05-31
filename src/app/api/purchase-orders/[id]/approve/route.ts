import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";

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
// Approved → quantity di-set ke approvedQty, status item APPROVED.
// Rejected → item dihapus (dibuang). PO → APPROVED (atau CANCELLED kalau semua di-reject).
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (access.role !== "HEAD_ADVERTISER") {
      return NextResponse.json({ error: "Hanya head advertiser yang bisa approve" }, { status: 403 });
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
      if (d.approved) {
        const q = parseInt(String(d.approvedQty));
        if (!Number.isFinite(q) || q <= 0) {
          return NextResponse.json(
            { error: "Qty yang disetujui harus lebih dari 0" },
            { status: 400 }
          );
        }
      }
    }

    const approvedCount = po.items.filter((i) => decisionByItem.get(i.id)!.approved).length;

    await prisma.$transaction(async (tx) => {
      for (const item of po.items) {
        const d = decisionByItem.get(item.id)!;
        if (d.approved) {
          const q = parseInt(String(d.approvedQty));
          await tx.purchaseOrderItem.update({
            where: { id: item.id },
            data: { approvalStatus: "APPROVED", approvedQty: q, quantity: q },
          });
        } else {
          // Reject = buang item dari PO.
          await tx.purchaseOrderItem.delete({ where: { id: item.id } });
        }
      }

      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: approvedCount > 0 ? "APPROVED" : "CANCELLED",
          approvedById: access.userId,
          approvedAt: new Date(),
        },
      });
    }, { timeout: 60_000, maxWait: 5_000 });

    const order = await prisma.purchaseOrder.findUnique({ where: { id }, include: includeAll });
    return NextResponse.json({
      ok: true,
      approvedCount,
      status: approvedCount > 0 ? "APPROVED" : "CANCELLED",
      message: approvedCount > 0
        ? `Approval selesai — ${approvedCount} SKU disetujui`
        : "Semua SKU ditolak — PO dibatalkan",
      order,
    });
  } catch (error) {
    console.error("Approve PO error:", error);
    return NextResponse.json({ error: "Gagal memproses approval" }, { status: 500 });
  }
}
