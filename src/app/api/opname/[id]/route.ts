import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";
import { getHppMap } from "@/lib/hpp";

export const maxDuration = 15;

// GET — SO detail with all items
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search") ?? "";

  const opname = await prisma.stockOpname.findUnique({
    where: { id },
    include: {
      warehouse: { select: { name: true } },
      items: {
        where: search ? {
          product: {
            OR: [
              { sku: { contains: search, mode: "insensitive" } },
              { name: { contains: search, mode: "insensitive" } },
            ],
          },
        } : undefined,
        include: {
          product: { select: { sku: true, name: true, category: true } },
        },
        orderBy: { product: { sku: "asc" } },
      },
    },
  });

  if (!opname || !canAccessWarehouse(access, opname.warehouseId)) {
    return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
  }

  // Lampirkan HPP per item buat hitung nilai selisih dalam Rupiah di UI.
  const hppMap = await getHppMap();
  const withHpp = {
    ...opname,
    items: opname.items.map((it) => ({ ...it, hpp: hppMap[it.productId] ?? 0 })),
  };
  return NextResponse.json(withHpp);
}

// PUT — Save physical qty for items
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const opnameRow = await prisma.stockOpname.findUnique({ where: { id }, select: { warehouseId: true } });
    if (!opnameRow || !canAccessWarehouse(access, opnameRow.warehouseId)) {
      return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
    }

    const body = await request.json();
    const { items } = body; // [{ id: itemId, physicalQty, note }]

    if (!Array.isArray(items)) {
      return NextResponse.json({ error: "items wajib array" }, { status: 400 });
    }

    for (const item of items) {
      const physicalQty = item.physicalQty !== null && item.physicalQty !== "" ? parseInt(String(item.physicalQty)) : null;
      const systemItem = await prisma.stockOpnameItem.findUnique({ where: { id: item.id } });
      const difference = physicalQty !== null && systemItem ? physicalQty - systemItem.systemQty : null;

      await prisma.stockOpnameItem.update({
        where: { id: item.id },
        data: {
          physicalQty,
          difference,
          note: item.note ?? undefined,
        },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Save SO items error:", error);
    return NextResponse.json({ error: "Gagal menyimpan" }, { status: 500 });
  }
}

// DELETE — Hapus SO. Hanya DRAFT yang boleh dihapus; SO COMPLETED adalah
// catatan audit (sudah menyesuaikan stok sistem) jadi tidak boleh dihapus.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const opname = await prisma.stockOpname.findUnique({
      where: { id },
      select: { warehouseId: true, status: true },
    });
    if (!opname || !canAccessWarehouse(access, opname.warehouseId)) {
      return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
    }
    if (opname.status === "COMPLETED") {
      return NextResponse.json(
        { error: "SO yang sudah selesai tidak bisa dihapus (catatan audit)" },
        { status: 409 }
      );
    }

    // Item ikut terhapus via onDelete: Cascade
    await prisma.stockOpname.delete({ where: { id } });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete SO error:", error);
    return NextResponse.json({ error: "Gagal menghapus SO" }, { status: 500 });
  }
}
