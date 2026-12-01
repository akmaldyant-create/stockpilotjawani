import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma, TransferStatus } from "@prisma/client";
import { getAccess } from "@/lib/access";
import { canManageTransfers, isOwnWarehouseOperator } from "@/lib/roles";

const VALID_STATUSES = new Set<TransferStatus>(["IN_TRANSIT", "RECEIVED", "CANCELLED"]);

// Dilempar saat stok gudang asal tidak cukup untuk qty yang mau dikirim.
class InsufficientStockError extends Error {
  productId: string;
  constructor(productId: string) {
    super(`Stok tidak cukup untuk produk ${productId}`);
    this.name = "InsufficientStockError";
    this.productId = productId;
  }
}

const includeAll = {
  fromWarehouse: { select: { id: true, name: true } },
  toWarehouse: { select: { id: true, name: true } },
  createdBy: { select: { name: true } },
  receivedBy: { select: { name: true } },
  items: { include: { product: { select: { id: true, sku: true, name: true } } } },
} satisfies Prisma.StockTransferInclude;

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canManageTransfers(access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const warehouseId = searchParams.get("warehouseId");
    const search = (searchParams.get("search") ?? "").trim();
    const page = Math.max(1, parseInt(searchParams.get("page") ?? "1") || 1);
    const limit = Math.max(1, Math.min(200, parseInt(searchParams.get("limit") ?? "50") || 50));
    const skip = (page - 1) * limit;

    const and: Prisma.StockTransferWhereInput[] = [];

    // STAFF cuma boleh lihat transfer yang menyangkut gudangnya (fail-closed jika belum punya gudang).
    if (isOwnWarehouseOperator(access, "transfer.manage")) {
      if (!access.warehouseId) {
        return NextResponse.json({ data: [], total: 0, page, limit, totalPages: 0 });
      }
      and.push({
        OR: [{ fromWarehouseId: access.warehouseId }, { toWarehouseId: access.warehouseId }],
      });
    }
    if (status && VALID_STATUSES.has(status.toUpperCase() as TransferStatus)) {
      and.push({ status: status.toUpperCase() as TransferStatus });
    }
    if (warehouseId) {
      and.push({ OR: [{ fromWarehouseId: warehouseId }, { toWarehouseId: warehouseId }] });
    }
    if (search) {
      and.push({
        OR: [
          { transferNo: { contains: search, mode: "insensitive" } },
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
        ],
      });
    }

    const where: Prisma.StockTransferWhereInput = and.length ? { AND: and } : {};

    const [data, total] = await Promise.all([
      prisma.stockTransfer.findMany({
        where,
        include: includeAll,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.stockTransfer.count({ where }),
    ]);

    return NextResponse.json({ data, total, page, limit, totalPages: Math.ceil(total / limit) });
  } catch (error) {
    console.error("Stock transfers GET error:", error);
    return NextResponse.json(
      { data: [], total: 0, page: 1, limit: 50, totalPages: 0 },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canManageTransfers(access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Transfer = operasi gudang → Super Admin, Admin Ops, atau Staff Gudang.
    if (!canManageTransfers(access)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const { fromWarehouseId, toWarehouseId, note, items } = body;

    if (!fromWarehouseId || !toWarehouseId || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: "Gudang asal, gudang tujuan, dan minimal 1 barang wajib diisi" },
        { status: 400 }
      );
    }
    if (fromWarehouseId === toWarehouseId) {
      return NextResponse.json(
        { error: "Gudang asal dan tujuan tidak boleh sama" },
        { status: 400 }
      );
    }
    // STAFF cuma boleh kirim DARI gudangnya sendiri.
    if (isOwnWarehouseOperator(access, "transfer.manage") && access.warehouseId !== fromWarehouseId) {
      return NextResponse.json(
        { error: "Kamu hanya bisa membuat transfer dari gudangmu sendiri" },
        { status: 403 }
      );
    }

    // Gabung qty per produk (kalau produk sama dimasukkan 2x), pastikan qty > 0.
    const qtyByProduct = new Map<string, number>();
    for (const it of items) {
      const pid = String(it.productId ?? "").trim();
      const qty = parseInt(String(it.qty ?? it.sentQty));
      if (!pid) return NextResponse.json({ error: "Ada baris barang tanpa produk" }, { status: 400 });
      if (!(qty > 0)) return NextResponse.json({ error: "Qty tiap barang harus lebih dari 0" }, { status: 400 });
      qtyByProduct.set(pid, (qtyByProduct.get(pid) ?? 0) + qty);
    }
    const productIds = [...qtyByProduct.keys()];

    const whCount = await prisma.warehouse.count({
      where: { id: { in: [fromWarehouseId, toWarehouseId] }, isActive: true },
    });
    if (whCount < 2) return NextResponse.json({ error: "Gudang tidak valid" }, { status: 400 });

    // Nomor transfer: TRF-YYYYMMDD-XXX (urut per hari).
    const today = new Date();
    const dateStr = today.toISOString().slice(0, 10).replace(/-/g, "");
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const todayEnd = new Date(todayStart);
    todayEnd.setDate(todayEnd.getDate() + 1);
    const countToday = await prisma.stockTransfer.count({
      where: { createdAt: { gte: todayStart, lt: todayEnd } },
    });
    const transferNo = `TRF-${dateStr}-${String(countToday + 1).padStart(3, "0")}`;

    // Transaksi: kurangi stok asal secara race-safe (WHERE quantity>=qty → anti-TOCTOU)
    // TANPA menyentuh StockMutation (ini bukan HPP keluar), lalu buat record transfer.
    // Kalau salah satu produk stoknya kurang → seluruh transaksi rollback.
    const created = await prisma.$transaction(async (tx) => {
      for (const pid of productIds) {
        const qty = qtyByProduct.get(pid)!;
        const res = await tx.inventory.updateMany({
          where: { productId: pid, warehouseId: fromWarehouseId, quantity: { gte: qty } },
          data: { quantity: { decrement: qty } },
        });
        if (res.count === 0) throw new InsufficientStockError(pid);
      }
      return tx.stockTransfer.create({
        data: {
          transferNo,
          fromWarehouseId,
          toWarehouseId,
          note: note ? String(note).trim() : null,
          createdById: access.userId,
          status: "IN_TRANSIT",
          items: {
            create: productIds.map((pid) => ({ productId: pid, sentQty: qtyByProduct.get(pid)! })),
          },
        },
        include: includeAll,
      });
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      const p = await prisma.product
        .findUnique({ where: { id: error.productId }, select: { sku: true } })
        .catch(() => null);
      return NextResponse.json(
        { error: `Stok gudang asal tidak cukup untuk ${p?.sku ?? "salah satu produk"}` },
        { status: 409 }
      );
    }
    console.error("Create transfer error:", error);
    return NextResponse.json({ error: "Gagal membuat transfer" }, { status: 500 });
  }
}
