import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordOutflow, recordInflow } from "@/lib/stock-mutation";
import { canAccessWarehouse, getAccess, scopedWarehouseId } from "@/lib/access";
import { canMutateStock, canViewMovements, canViewCost } from "@/lib/roles";
import { getHppAsOfResolver } from "@/lib/hpp";

export async function GET(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canViewMovements(access)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const showCost = canViewCost(access);

  const { searchParams } = new URL(request.url);
  let warehouseId: string | null = null;
  try {
    warehouseId = scopedWarehouseId(access, searchParams.get("warehouseId"));
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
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

  // Total HPP keluar pakai HPP point-in-time (HPP saat tanggal mutasi), bukan weighted
  // terbaru — biar angka historis tidak ikut bergeser tiap ada PO baru di kemudian hari.
  const [mutations, outRows, hppAsOf] = await Promise.all([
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
    // Baris outflow saja (kolom minimal), tidak di-cap biar total HPP akurat lintas range.
    showCost
      ? prisma.stockMutation.findMany({
          where: { ...where, outQty: { gt: 0 } },
          select: { productId: true, date: true, outQty: true },
        })
      : Promise.resolve([]),
    showCost ? getHppAsOfResolver() : Promise.resolve(null),
  ]);

  const totalIn = mutations.reduce((s, m) => s + m.inQty, 0);
  const totalOut = mutations.reduce((s, m) => s + m.outQty, 0);
  // SKU keluar yang HPP-nya tidak diketahui (kontribusi 0 ke total) — biar total tidak diam-diam
  // understated tanpa user sadar.
  const missingProductIds = new Set<string>();   // bener-bener tanpa HPP
  const estimatedProductIds = new Set<string>(); // pakai HPP estimasi (PO belum diterima)
  const totalHppOut = showCost && hppAsOf
    ? outRows.reduce((s, m) => {
        const { value, source } = hppAsOf(m.productId, m.date);
        if (source === null) missingProductIds.add(m.productId);
        else if (source === "committed" || source === "initial") estimatedProductIds.add(m.productId);
        return s + m.outQty * (value ?? 0);
      }, 0)
    : null;

  let missingHppSkus: string[] = [];
  let estimatedHppSkus: string[] = [];
  const allHppIds = showCost ? [...new Set([...missingProductIds, ...estimatedProductIds])] : [];
  if (allHppIds.length > 0) {
    const prods = await prisma.product.findMany({
      where: { id: { in: allHppIds } },
      select: { id: true, sku: true },
    });
    const skuById = new Map(prods.map((p) => [p.id, p.sku]));
    missingHppSkus = [...missingProductIds].map((id) => skuById.get(id)).filter((x): x is string => !!x).sort();
    estimatedHppSkus = [...estimatedProductIds].map((id) => skuById.get(id)).filter((x): x is string => !!x).sort();
  }

  return NextResponse.json({
    mutations,
    summary: {
      totalIn, totalOut, net: totalIn - totalOut, count: mutations.length, totalHppOut,
      missingHppCount: missingHppSkus.length,
      missingHppSkus: missingHppSkus.slice(0, 50),
      estimatedHppCount: estimatedHppSkus.length,
      estimatedHppSkus: estimatedHppSkus.slice(0, 50),
    },
  });
}

export async function POST(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canMutateStock(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const body = await request.json();
    const { productId, warehouseId, date, qty, type, note } = body;

    if (!productId || !warehouseId || !qty || !type) {
      return NextResponse.json({ error: "productId, warehouseId, qty, dan type wajib diisi" }, { status: 400 });
    }
    if (!canAccessWarehouse(access, warehouseId)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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
        // Manual adjustment (admin/OWNER) — JANGAN di-gate, ini koreksi sengaja.
        await recordOutflow(productId, warehouseId, mutDate, quantity, tx, { allowNegative: true });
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
