import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse, scopedWarehouseId } from "@/lib/access";
import { getHppMap } from "@/lib/hpp";

export const maxDuration = 30;

// GET — List SO sessions (with optional pagination)
export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const warehouseId = scopedWarehouseId(access, searchParams.get("warehouseId"));
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const where: Record<string, unknown> = {};
    if (status) where.status = status;
    if (warehouseId) where.warehouseId = warehouseId;

    const hppMap = await getHppMap(); // avg HPP per produk buat nilai selisih dalam Rupiah

    const include = {
      warehouse: { select: { name: true } },
      _count: { select: { items: true } },
      items: { select: { physicalQty: true, difference: true, productId: true } },
    };

    function mapOpname(o: {
      id: string;
      warehouseId: string;
      warehouse: { name: string };
      date: Date;
      status: string;
      startedAt: Date | null;
      completedAt: Date | null;
      note: string | null;
      _count: { items: number };
      items: { physicalQty: number | null; difference: number | null; productId: string }[];
    }) {
      const filledCount = o.items.filter((i) => i.physicalQty !== null).length;
      const totalDiff = o.items.reduce((s, i) => s + (i.difference ?? 0), 0);
      const totalDiffRp = o.items.reduce((s, i) => s + (i.difference ?? 0) * (hppMap[i.productId] ?? 0), 0);
      const diffCount = o.items.filter((i) => i.difference !== null && i.difference !== 0).length;
      // Produk yang punya selisih tapi HPP-nya 0 → nilai Rp-nya gak ke-hitung (total jadi understated).
      const noHppCount = o.items.filter((i) => (i.difference ?? 0) !== 0 && (hppMap[i.productId] ?? 0) === 0).length;
      return {
        id: o.id,
        warehouseId: o.warehouseId,
        warehouseName: o.warehouse.name,
        date: o.date,
        status: o.status,
        startedAt: o.startedAt,
        completedAt: o.completedAt,
        note: o.note,
        totalItems: o._count.items,
        filledCount,
        totalDifference: totalDiff,
        totalDifferenceRp: totalDiffRp,
        noHppCount,
        diffCount,
      };
    }

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(200, parseInt(limitParam ?? "50") || 50));
      const skip = (page - 1) * limit;

      const [opnames, total] = await Promise.all([
        prisma.stockOpname.findMany({
          where,
          include,
          orderBy: { createdAt: "desc" },
          skip,
          take: limit,
        }),
        prisma.stockOpname.count({ where }),
      ]);

      return NextResponse.json({ data: opnames.map(mapOpname), total, page, limit });
    }

    const opnames = await prisma.stockOpname.findMany({
      where,
      include,
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json(opnames.map(mapOpname));
  } catch (error) {
    console.error("Opname GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

// POST — Create SO session
export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await request.json();
    const requestedWh: string | undefined = body.warehouseId;
    const warehouseId = access.role === "WAREHOUSE_STAFF"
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
