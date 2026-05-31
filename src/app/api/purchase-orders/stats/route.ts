import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 10;

/**
 * Lightweight PO counts for dashboard cards.
 * Independent of date/search filters so totals remain stable as the user navigates.
 */
export async function GET() {
  try {
    const [pendingApproval, approved, ordered, paid, received] = await Promise.all([
      prisma.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }),
      prisma.purchaseOrder.count({ where: { status: "APPROVED" } }),
      prisma.purchaseOrder.count({ where: { status: "ORDERED" } }),
      prisma.purchaseOrder.count({ where: { status: "PAID" } }),
      prisma.purchaseOrder.count({ where: { status: "RECEIVED" } }),
    ]);

    return NextResponse.json({ pendingApproval, approved, ordered, paid, received, active: ordered + paid });
  } catch (error) {
    console.error("PO stats error:", error);
    return NextResponse.json({ pendingApproval: 0, approved: 0, ordered: 0, paid: 0, received: 0, active: 0 }, { status: 503 });
  }
}
