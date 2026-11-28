import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";
import { canManageOpname, isOpsOrAbove } from "@/lib/roles";
import { ONE_TIME_CORRECTION_OPNAME_ID } from "@/lib/opname-correction";
import {
  buildBulkOpnameItemUpdate,
  OpnameItemsInputError,
  parseOpnameItems,
} from "@/lib/opname-items";
import { paginationMeta, parsePositiveInt } from "@/lib/pagination";
import type { Prisma } from "@prisma/client";

export const maxDuration = 30;

// GET — Detail paginated untuk UI baru; tanpa parameter tetap kontrak full-set legacy.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!canManageOpname(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search")?.trim().slice(0, 100) ?? "";
  const paginated = ["page", "limit", "search", "sortKey", "sortDir"].some((key) => searchParams.has(key));

  const opname = await prisma.stockOpname.findUnique({
    where: { id },
    include: {
      warehouse: { select: { name: true } },
    },
  });

  if (!opname || !canAccessWarehouse(access, opname.warehouseId)) {
    return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
  }

  const canCorrectOnce =
    isOpsOrAbove(access.role) &&
    opname.id === ONE_TIME_CORRECTION_OPNAME_ID &&
    opname.status === "COMPLETED" &&
    opname.correctionUsedAt === null;

  if (searchParams.get("view") === "print") {
    const items = await prisma.stockOpnameItem.findMany({
      where: { opnameId: id },
      select: {
        systemQty: true,
        product: { select: { sku: true, name: true } },
      },
      orderBy: { product: { sku: "asc" } },
    });
    return NextResponse.json({
      id: opname.id,
      date: opname.date,
      warehouse: opname.warehouse,
      items,
    });
  }

  const itemWhere: Prisma.StockOpnameItemWhereInput = {
    opnameId: id,
    ...(search
      ? {
          product: {
            OR: [
              { sku: { contains: search, mode: "insensitive" } },
              { name: { contains: search, mode: "insensitive" } },
            ],
          },
        }
      : {}),
  };
  const productSelect = { sku: true, name: true, category: true } as const;

  if (!paginated) {
    const items = await prisma.stockOpnameItem.findMany({
      where: itemWhere,
      include: { product: { select: productSelect } },
      orderBy: { product: { sku: "asc" } },
    });
    return NextResponse.json({ ...opname, items, canCorrectOnce });
  }

  const requestedPage = parsePositiveInt(searchParams.get("page"), 1);
  const limit = Math.min(100, parsePositiveInt(searchParams.get("limit"), 50));
  const sortKey = searchParams.get("sortKey");
  const sortDir = searchParams.get("sortDir") === "desc" ? "desc" : "asc";
  const orderBy: Prisma.StockOpnameItemOrderByWithRelationInput[] =
    sortKey === "system"
      ? [{ systemQty: sortDir }, { product: { sku: "asc" } }]
      : sortKey === "physical"
        ? [{ physicalQty: { sort: sortDir, nulls: "last" } }, { product: { sku: "asc" } }]
        : sortKey === "difference"
          ? [{ difference: { sort: sortDir, nulls: "last" } }, { product: { sku: "asc" } }]
          : [{ product: { sku: sortDir } }];

  const [total, totalItems, filledCount, diffCount] = await Promise.all([
    prisma.stockOpnameItem.count({ where: itemWhere }),
    prisma.stockOpnameItem.count({ where: { opnameId: id } }),
    prisma.stockOpnameItem.count({ where: { opnameId: id, physicalQty: { not: null } } }),
    prisma.stockOpnameItem.count({ where: { opnameId: id, difference: { not: 0 } } }),
  ]);
  const pagination = paginationMeta(requestedPage, limit, total);
  const items = await prisma.stockOpnameItem.findMany({
    where: itemWhere,
    include: { product: { select: productSelect } },
    orderBy,
    skip: pagination.skip,
    take: pagination.limit,
  });
  const metadata = {
    page: pagination.page,
    limit: pagination.limit,
    total: pagination.total,
    totalPages: pagination.totalPages,
  };
  return NextResponse.json({
    ...opname,
    items,
    canCorrectOnce,
    pagination: metadata,
    summary: {
      totalItems,
      filledCount,
      missingCount: totalItems - filledCount,
      diffCount,
    },
  });
}

// PUT — Save physical qty for items
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canManageOpname(access.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!canManageOpname(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
    const opnameRow = await prisma.stockOpname.findUnique({
      where: { id },
      select: {
        warehouseId: true,
        status: true,
      },
    });
    if (!opnameRow || !canAccessWarehouse(access, opnameRow.warehouseId)) {
      return NextResponse.json({ error: "SO tidak ditemukan" }, { status: 404 });
    }
    if (opnameRow.status !== "DRAFT") {
      return NextResponse.json(
        { error: "SO yang sudah selesai terkunci dan tidak dapat diubah" },
        { status: 409 }
      );
    }

    const body = await request.json();
    let items;
    try {
      items = parseOpnameItems(body.items);
    } catch (error) {
      if (error instanceof OpnameItemsInputError) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }

    if (items.length === 0) {
      return NextResponse.json({ ok: true, savedCount: 0 });
    }

    const validCount = await prisma.stockOpnameItem.count({
      where: { opnameId: id, id: { in: items.map((item) => item.id) } },
    });
    if (validCount !== items.length) {
      return NextResponse.json({ error: "Ada item yang bukan milik SO ini" }, { status: 400 });
    }

    // Satu statement SQL: semua item berhasil bersama-sama atau tidak ada yang berubah.
    // Guard status DRAFT mencegah race dengan finalisasi.
    const savedCount = await prisma.$executeRaw(
      buildBulkOpnameItemUpdate(id, items, { onlyWhileDraft: true })
    );
    if (savedCount !== items.length) {
      return NextResponse.json(
        { error: "SO berubah atau sudah dikunci saat proses simpan. Muat ulang halaman." },
        { status: 409 }
      );
    }

    return NextResponse.json({ ok: true, savedCount });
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
    if (!canManageOpname(access.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!canManageOpname(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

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
