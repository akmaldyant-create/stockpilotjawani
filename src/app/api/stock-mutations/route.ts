import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { recordOutflow, recordInflow } from "@/lib/stock-mutation";
import { getAccess } from "@/lib/access";

export async function GET(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const warehouseId = searchParams.get("warehouseId");
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  const days = parseInt(searchParams.get("days") ?? "30");

  const where: Record<string, unknown> = {};

  // Date filter: use dateFrom/dateTo if provided, otherwise last N days
  let dateGte: Date;
  let dateLte: Date | null = null;
  if (dateFrom && dateTo) {
    dateGte = new Date(dateFrom);
    dateLte = new Date(dateTo);
    dateLte.setHours(23, 59, 59, 999);
    where.date = { gte: dateGte, lte: dateLte };
  } else {
    dateGte = new Date();
    dateGte.setDate(dateGte.getDate() - days);
    where.date = { gte: dateGte };
  }

  if (warehouseId) where.warehouseId = warehouseId;

  // Parallel: rows + total HPP keluar (SUM of avg_hpp × outQty across filtered rows)
  const warehouseFilter = warehouseId
    ? Prisma.sql`AND sm."warehouseId" = ${warehouseId}`
    : Prisma.empty;
  const dateLteFilter = dateLte
    ? Prisma.sql`AND sm.date <= ${dateLte}`
    : Prisma.empty;

  const [mutations, hppOutRows] = await Promise.all([
    // Slim select — page cuma render date, inQty, outQty, product.sku/name, warehouse.name.
    // Drop product.category dan warehouse.id (declared di interface tapi gak dirender).
    // Safety cap 10k row buat protect kalau user kasih date range gede.
    prisma.stockMutation.findMany({
      where,
      select: {
        id: true,
        date: true,
        inQty: true,
        outQty: true,
        product: { select: { sku: true, name: true } },
        warehouse: { select: { name: true } },
      },
      orderBy: [{ date: "desc" }, { product: { sku: "asc" } }],
      take: 10000,
    }),
    prisma.$queryRaw<Array<{ total_hpp_out: number }>>`
      SELECT COALESCE(SUM(sm."outQty" * COALESCE(p."manualHpp", hpp.avg_hpp, 0)), 0)::float AS total_hpp_out
      FROM "StockMutation" sm
      JOIN "Product" p ON p.id = sm."productId"
      LEFT JOIN (
        SELECT poi."productId",
               SUM(COALESCE(poi."adjustedPrice", poi."buyPrice") * COALESCE(poi."receivedQty", poi.quantity))
               / NULLIF(SUM(COALESCE(poi."receivedQty", poi.quantity)), 0) AS avg_hpp
        FROM "PurchaseOrderItem" poi
        JOIN "PurchaseOrder" po ON po.id = poi."purchaseOrderId"
        WHERE po.status = 'RECEIVED'
        GROUP BY poi."productId"
      ) hpp ON hpp."productId" = sm."productId"
      WHERE sm.date >= ${dateGte}
        ${dateLteFilter}
        ${warehouseFilter}
        AND sm."outQty" > 0
    `,
  ]);

  const totalIn = mutations.reduce((s, m) => s + m.inQty, 0);
  const totalOut = mutations.reduce((s, m) => s + m.outQty, 0);
  const totalHppOut = hppOutRows[0]?.total_hpp_out ?? 0;

  return NextResponse.json({
    mutations,
    summary: { totalIn, totalOut, net: totalIn - totalOut, count: mutations.length, totalHppOut },
  });
}

export async function POST(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (access.role !== "OWNER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const body = await request.json();
    const { productId, warehouseId, date, qty, type, note } = body;

    if (!productId || !warehouseId || !qty || !type) {
      return NextResponse.json({ error: "productId, warehouseId, qty, dan type wajib diisi" }, { status: 400 });
    }

    const quantity = parseInt(String(qty));
    if (quantity <= 0) {
      return NextResponse.json({ error: "Qty harus lebih dari 0" }, { status: 400 });
    }

    const mutDate = date ? new Date(date) : new Date();

    if (type !== "in" && type !== "out") {
      return NextResponse.json({ error: "Type harus 'in' atau 'out'" }, { status: 400 });
    }

    // Wrap inflow/outflow + audit log dalam transaction biar atomic.
    // Sebelumnya: kalau recordInflow sukses tapi StockMovement.create fail,
    // stok berubah tanpa audit trail.
    await prisma.$transaction(async (tx) => {
      if (type === "out") {
        await recordOutflow(productId, warehouseId, mutDate, quantity, tx);
      } else {
        await recordInflow(productId, warehouseId, mutDate, quantity, tx);
      }
      if (note) {
        await tx.stockMovement.create({
          data: {
            productId,
            warehouseId,
            type: type === "out" ? "OUT" : "IN",
            quantity: type === "out" ? -quantity : quantity,
            note: `Manual: ${note}`,
          },
        });
      }
    });

    return NextResponse.json({ ok: true, type, qty: quantity });
  } catch (error) {
    console.error("Manual mutation error:", error);
    return NextResponse.json({ error: "Gagal input mutasi" }, { status: 500 });
  }
}
