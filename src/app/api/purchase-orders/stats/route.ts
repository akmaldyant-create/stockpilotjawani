import { NextRequest, NextResponse } from "next/server";
import { queryDirectPg } from "@/lib/cloudflare/direct-pg";
import { dbContext, prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getAccess } from "@/lib/access";
import { can } from "@/lib/permissions";
import { canViewCost, isWarehouseScopedRole } from "@/lib/roles";

export const maxDuration = 10;

type PoStatsCountRow = { status: string; cnt: number | bigint };

function formatPoStats(rows: ReadonlyArray<{ status: string; count: number }>) {
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = r.count;
  const pendingApproval = counts.PENDING_APPROVAL ?? 0;
  const approved = counts.APPROVED ?? 0;
  const ordered = counts.ORDERED ?? 0;
  const paid = counts.PAID ?? 0;
  const received = counts.RECEIVED ?? 0;
  return { pendingApproval, approved, ordered, paid, received, active: ordered + paid };
}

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

    const effectiveWarehouseId = warehouseOnly ? access.warehouseId! : (warehouseId || null);
    const dateFromObj = dateFrom ? new Date(dateFrom) : null;
    const dateToObj = dateTo ? (() => { const d = new Date(dateTo); d.setHours(23, 59, 59, 999); return d; })() : null;

    if (!search) {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (effectiveWarehouseId) {
        params.push(effectiveWarehouseId);
        clauses.push(`"warehouseId" = $${params.length}`);
      }
      if (dateFromObj) {
        params.push(dateFromObj);
        clauses.push(`"orderDate" >= $${params.length}`);
      }
      if (dateToObj) {
        params.push(dateToObj);
        clauses.push(`"orderDate" <= $${params.length}`);
      }
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const directRows = await queryDirectPg<PoStatsCountRow>(
        `SELECT "status"::text AS "status", COUNT(*)::int AS "cnt" FROM "PurchaseOrder" ${whereSql} GROUP BY "status"`,
        params,
        { skip: Boolean(dbContext.getStore()) },
      );
      if (directRows !== null) {
        return NextResponse.json(
          formatPoStats(directRows.map((r) => ({ status: r.status, count: Number(r.cnt ?? 0) }))),
        );
      }
    }

    // Filter dasar (tanpa status) — disamakan dgn daftar PO biar angkanya konsisten
    const base: Prisma.PurchaseOrderWhereInput = {};
    if (effectiveWarehouseId) base.warehouseId = effectiveWarehouseId;

    if (dateFromObj || dateToObj) {
      const dateFilter: { gte?: Date; lte?: Date } = {};
      if (dateFromObj) dateFilter.gte = dateFromObj;
      if (dateToObj) dateFilter.lte = dateToObj;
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

    const grouped = await prisma.purchaseOrder.groupBy({
      by: ["status"],
      where: base,
      _count: { _all: true },
    });

    return NextResponse.json(
      formatPoStats(grouped.map((g) => ({ status: g.status, count: g._count._all }))),
    );
  } catch (error) {
    console.error("PO stats error:", error);
    return NextResponse.json({ pendingApproval: 0, approved: 0, ordered: 0, paid: 0, received: 0, active: 0 }, { status: 503 });
  }
}
