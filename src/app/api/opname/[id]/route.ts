import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, canAccessWarehouse } from "@/lib/access";
import { ONE_TIME_CORRECTION_OPNAME_ID } from "@/lib/opname-correction";
import {
  buildBulkOpnameItemUpdate,
  OpnameItemsInputError,
  parseOpnameItems,
} from "@/lib/opname-items";

export const maxDuration = 30;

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

  return NextResponse.json({
    ...opname,
    canCorrectOnce:
      access.role === "OWNER" &&
      opname.id === ONE_TIME_CORRECTION_OPNAME_ID &&
      opname.status === "COMPLETED" &&
      opname.correctionUsedAt === null,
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

    const { id } = await params;
    const opnameRow = await prisma.stockOpname.findUnique({
      where: { id },
      select: {
        warehouseId: true,
        status: true,
        items: { select: { id: true } },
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

    const validIds = new Set(opnameRow.items.map((item) => item.id));
    if (items.some((item) => !validIds.has(item.id))) {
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
