import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse, scopedWarehouseId } from "@/lib/access";
import { canManageOpname, canViewCost, isOwnWarehouseOperator } from "@/lib/roles";
import { getHppMap } from "@/lib/hpp";
import { paginationMeta, parsePositiveInt } from "@/lib/pagination";
import type { Prisma } from "@prisma/client";

export const maxDuration = 30;

// GET — List SO sessions. Pemanggil tanpa page/limit tetap menerima array legacy.
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const paginated = searchParams.has("page") || searchParams.has("limit");
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canManageOpname(access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const showCost = canViewCost(access);

    const status = searchParams.get("status");
    const warehouseId = scopedWarehouseId(access, searchParams.get("warehouseId"));

    const where: Prisma.StockOpnameWhereInput = {};
    if (status === "DRAFT" || status === "COMPLETED") where.status = status;
    if (warehouseId) where.warehouseId = warehouseId;
    const [total, statusGroups] = await Promise.all([
      prisma.stockOpname.count({ where }),
      prisma.stockOpname.groupBy({ by: ["status"], where, _count: { _all: true } }),
    ]);
    const requestedPage = parsePositiveInt(searchParams.get("page"), 1);
    const limit = paginated ? Math.min(100, parsePositiveInt(searchParams.get("limit"), 50)) : Math.max(1, total);
    const pagination = paginationMeta(requestedPage, limit, total);

    const opnames = await prisma.stockOpname.findMany({
      where,
      select: {
        id: true,
        warehouseId: true,
        warehouse: { select: { name: true } },
        date: true,
        status: true,
        startedAt: true,
        completedAt: true,
        note: true,
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: pagination.skip,
      take: pagination.limit,
    });

    const ids = opnames.map((item) => item.id);
    const [filledGroups, differenceGroups, differenceItems] = ids.length
      ? await Promise.all([
          prisma.stockOpnameItem.groupBy({
            by: ["opnameId"],
            where: { opnameId: { in: ids }, physicalQty: { not: null } },
            _count: { _all: true },
          }),
          prisma.stockOpnameItem.groupBy({
            by: ["opnameId"],
            where: { opnameId: { in: ids }, difference: { not: 0 } },
            _count: { _all: true },
            _sum: { difference: true },
          }),
          prisma.stockOpnameItem.findMany({
            where: { opnameId: { in: ids }, difference: { not: 0 } },
            select: { opnameId: true, productId: true, difference: true },
          }),
        ])
      : [[], [], []];

    const hppMap = showCost && differenceItems.length > 0 ? await getHppMap() : {};
    const filledById = new Map(filledGroups.map((item) => [item.opnameId, item._count._all]));
    const differenceById = new Map(differenceGroups.map((item) => [item.opnameId, item]));
    const differenceRpById = new Map<string, number>();
    const noHppById = new Map<string, number>();
    if (showCost) {
      for (const item of differenceItems) {
        const difference = item.difference ?? 0;
        const hpp = hppMap[item.productId] ?? 0;
        differenceRpById.set(item.opnameId, (differenceRpById.get(item.opnameId) ?? 0) + difference * hpp);
        if (hpp === 0) noHppById.set(item.opnameId, (noHppById.get(item.opnameId) ?? 0) + 1);
      }
    }

    const data = opnames.map((opname) => {
      const difference = differenceById.get(opname.id);
      return {
        id: opname.id,
        warehouseId: opname.warehouseId,
        warehouseName: opname.warehouse.name,
        date: opname.date,
        status: opname.status,
        startedAt: opname.startedAt,
        completedAt: opname.completedAt,
        note: opname.note,
        totalItems: opname._count.items,
        filledCount: filledById.get(opname.id) ?? 0,
        totalDifference: difference?._sum.difference ?? 0,
        totalDifferenceRp: showCost ? (differenceRpById.get(opname.id) ?? 0) : null,
        noHppCount: showCost ? (noHppById.get(opname.id) ?? 0) : 0,
        diffCount: difference?._count._all ?? 0,
      };
    });

    if (!paginated) return NextResponse.json(data);

    const statusCounts = Object.fromEntries(statusGroups.map((item) => [item.status, item._count._all]));
    const metadata = {
      page: pagination.page,
      limit: pagination.limit,
      total: pagination.total,
      totalPages: pagination.totalPages,
    };
    return NextResponse.json({
      data,
      ...metadata,
      summary: {
        total,
        draft: statusCounts.DRAFT ?? 0,
        completed: statusCounts.COMPLETED ?? 0,
      },
    });
  } catch (error) {
    console.error("Opname GET error:", error);
    return NextResponse.json(
      paginated ? { error: "Gagal mengambil riwayat Stock Opname" } : [],
      { status: 503 },
    );
  }
}

// POST — Create SO session
export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canManageOpname(access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const requestedWh: string | undefined = body.warehouseId;
    const warehouseId = isOwnWarehouseOperator(access, "opname.manage")
      ? access.warehouseId!
      : requestedWh;

    if (!warehouseId) {
      return NextResponse.json({ error: "warehouseId wajib" }, { status: 400 });
    }
    if (!canAccessWarehouse(access, warehouseId)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const today = new Date();
    const dateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    // Scope SO ke produk yang benar-benar ditangani gudang ini (bukan seluruh katalog).
    // Masuk SO kalau, di gudang ini, produk: punya stok sekarang, ATAU pernah ada mutasi
    // stok (in/out), ATAU pernah dikirim (OutboundOrder), ATAU punya PO (termasuk yang
    // belum diterima). Dengan begini barang yang stoknya habis tapi pernah ada PO/mutasi
    // tetap ikut diopname, tanpa membanjiri SO dengan produk milik gudang lain.
    const scopedProducts = await prisma.product.findMany({
      where: {
        isActive: true,
        OR: [
          { inventory: { some: { warehouseId, quantity: { not: 0 } } } },
          { stockMutations: { some: { warehouseId } } },
          { outboundOrderItems: { some: { outboundOrder: { warehouseId } } } },
          { purchaseOrderItems: { some: { purchaseOrder: { warehouseId, status: { in: ["RECEIVED", "PAID", "ORDERED"] } } } } },
        ],
      },
      select: {
        id: true,
        inventory: {
          where: { warehouseId },
          select: { quantity: true },
        },
      },
      orderBy: { sku: "asc" },
    });

    // Buat SO parent lalu items via createMany (lebih cepat untuk ratusan/ribuan produk).
    // Atomic: kalau createMany gagal, SO parent ikut di-rollback.
    const opname = await prisma.$transaction(
      async (tx) => {
        const so = await tx.stockOpname.create({
          data: { warehouseId, date: dateOnly },
        });
        if (scopedProducts.length > 0) {
          await tx.stockOpnameItem.createMany({
            data: scopedProducts.map((p) => ({
              opnameId: so.id,
              productId: p.id,
              systemQty: p.inventory[0]?.quantity ?? 0,
            })),
          });
        }
        return so;
      },
      { timeout: 20_000, maxWait: 5_000 }
    );

    return NextResponse.json({ id: opname.id }, { status: 201 });
  } catch (error) {
    console.error("Create SO error:", error);
    return NextResponse.json({ error: "Gagal membuat SO" }, { status: 500 });
  }
}
