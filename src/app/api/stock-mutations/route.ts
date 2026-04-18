import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordOutflow, recordInflow } from "@/lib/stock-mutation";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const warehouseId = searchParams.get("warehouseId");
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  const days = parseInt(searchParams.get("days") ?? "30");

  const where: Record<string, unknown> = {};

  // Date filter: use dateFrom/dateTo if provided, otherwise last N days
  if (dateFrom && dateTo) {
    const from = new Date(dateFrom);
    const to = new Date(dateTo);
    to.setHours(23, 59, 59, 999);
    where.date = { gte: from, lte: to };
  } else {
    const since = new Date();
    since.setDate(since.getDate() - days);
    where.date = { gte: since };
  }

  if (warehouseId) where.warehouseId = warehouseId;

  const mutations = await prisma.stockMutation.findMany({
    where,
    include: {
      product: { select: { sku: true, name: true, category: true } },
      warehouse: { select: { id: true, name: true } },
    },
    orderBy: [{ date: "desc" }, { product: { sku: "asc" } }],
  });

  const totalIn = mutations.reduce((s, m) => s + m.inQty, 0);
  const totalOut = mutations.reduce((s, m) => s + m.outQty, 0);

  return NextResponse.json({
    mutations,
    summary: { totalIn, totalOut, net: totalIn - totalOut, count: mutations.length },
  });
}

export async function POST(request: NextRequest) {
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

    if (type === "out") {
      await recordOutflow(productId, warehouseId, mutDate, quantity);
    } else if (type === "in") {
      await recordInflow(productId, warehouseId, mutDate, quantity);
    } else {
      return NextResponse.json({ error: "Type harus 'in' atau 'out'" }, { status: 400 });
    }

    // Log note if provided
    if (note) {
      await prisma.stockMovement.create({
        data: {
          productId,
          warehouseId,
          type: type === "out" ? "OUT" : "IN",
          quantity: type === "out" ? -quantity : quantity,
          note: `Manual: ${note}`,
        },
      });
    }

    return NextResponse.json({ ok: true, type, qty: quantity });
  } catch (error) {
    console.error("Manual mutation error:", error);
    return NextResponse.json({ error: "Gagal input mutasi" }, { status: 500 });
  }
}
