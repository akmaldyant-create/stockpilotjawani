import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getAccess } from "@/lib/access";
import { can } from "@/lib/permissions";
import { canViewCost, isWarehouseScopedRole } from "@/lib/roles";

export const maxDuration = 10;

type POStatus = "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID" | "RECEIVED" | "CANCELLED";

/**
 * Hitungan PO per status.
 * - Tanpa query param → total keseluruhan (dipakai kartu ringkasan atas & label tab).
 * - Dengan dateFrom/dateTo/search/warehouseId → hitungan tersaring; filternya disamakan
 *   persis dgn daftar PO di /api/purchase-orders (dipakai sub-tab Status di PO Aktif).
 */
export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const allowCost = canViewCost(access);
    const allowReceive = can(access, "po.receive");
    const warehouseOnly = isWarehouseScopedRole(access) && !can(access, "warehouse.all");
    if (!allowCost && !allowReceive) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (warehouseOnly && !access.warehouseId) {
      return NextResponse.json({ pendingApproval: 0, approved: 0, ordered: 0, paid: 0, received: 0, active: 0 });
    }
    const { searchParams } = new URL(request.url);
    const dateFrom = searchParams.get("dateFrom"); // YYYY-MM-DD
    const dateTo = searchParams.get("dateTo"); // YYYY-MM-DD
    const search = (searchParams.get("search") ?? "").trim();
    const warehouseId = searchParams.get("warehouseId");

    // Filter dasar (tanpa status) — disamakan dgn daftar PO biar angkanya konsisten
    const base: Prisma.PurchaseOrderWhereInput = {};
    if (warehouseOnly) base.warehouseId = access.warehouseId!;
    else if (warehouseId) base.warehouseId = warehouseId;

    if (dateFrom || dateTo) {
      const dateFilter: { gte?: Date; lte?: Date } = {};
      if (dateFrom) dateFilter.gte = new Date(dateFrom);
      if (dateTo) {
        const to = new Date(dateTo);
        to.setHours(23, 59, 59, 999);
        dateFilter.lte = to;
      }
      base.orderDate = dateFilter;
    }

    if (search) {
      base.OR = [
        { poNumber: { contains: search, mode: "insensitive" } },
        { shopeeOrderNo: { contains: search, mode: "insensitive" } },
        ...(allowCost ? [{ supplier: { name: { contains: search, mode: "insensitive" as const } } }] : []),
        {
          items: {
            some: {
              product: {
                OR: [
                  { sku: { contains: search, mode: "insensitive" } },
                  { name: { contains: search, mode: "insensitive" } },
                ],
              },
            },
          },
        },
      ];
    }

    const countStatus = (status: POStatus) =>
      prisma.purchaseOrder.count({ where: { ...base, status } });

    const [pendingApproval, approved, ordered, paid, received] = await Promise.all([
      countStatus("PENDING_APPROVAL"),
      countStatus("APPROVED"),
      countStatus("ORDERED"),
      countStatus("PAID"),
      countStatus("RECEIVED"),
    ]);

    return NextResponse.json({ pendingApproval, approved, ordered, paid, received, active: ordered + paid });
  } catch (error) {
    console.error("PO stats error:", error);
    return NextResponse.json({ pendingApproval: 0, approved: 0, ordered: 0, paid: 0, received: 0, active: 0 }, { status: 503 });
  }
}
