import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordOutflow } from "@/lib/stock-mutation";
import { getAccess, canAccessWarehouse, scopedWarehouseId } from "@/lib/access";

/**
 * POST /api/packing-scan — Scan resi barcode, confirm packing, record outflow
 */
export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { resi, packedByName, swaps } = await request.json() as {
      resi?: string;
      packedByName?: string;
      swaps?: { itemId: string; newProductId: string }[];
    };
    const cleanResi = (resi ?? "").replace(/^'/, "").trim();
    const cleanPacker = (packedByName ?? "").trim() || null;
    const swapList = Array.isArray(swaps) ? swaps.filter((s) => s?.itemId && s?.newProductId) : [];

    if (!cleanResi) {
      return NextResponse.json({ error: "Resi tidak boleh kosong" }, { status: 400 });
    }
    if (!cleanPacker) {
      return NextResponse.json({ error: "Pilih nama packer dulu" }, { status: 400 });
    }

    const order = await prisma.outboundOrder.findUnique({
      where: { resi: cleanResi },
      include: {
        items: { include: { product: { select: { id: true, sku: true, name: true } } } },
        warehouse: { select: { id: true, name: true } },
      },
    });

    if (!order || !canAccessWarehouse(access, order.warehouseId)) {
      return NextResponse.json({ error: "Resi tidak ditemukan dalam sistem" }, { status: 404 });
    }

    if (order.status === "SCANNED") {
      return NextResponse.json({
        error: "Resi sudah di-scan sebelumnya",
        scannedAt: order.scannedAt,
      }, { status: 409 });
    }

    if (order.status === "CANCELLED") {
      return NextResponse.json({ error: "Order sudah dibatalkan" }, { status: 410 });
    }

    const userId = access.userId;

    // Apply swaps first (if any): update item.productId + save originalProductId
    if (swapList.length > 0) {
      const itemIds = new Set(order.items.map((i) => i.id));
      for (const s of swapList) {
        if (!itemIds.has(s.itemId)) {
          return NextResponse.json({ error: "Item swap tidak valid" }, { status: 400 });
        }
      }
      // Validate target products exist
      const targetIds = [...new Set(swapList.map((s) => s.newProductId))];
      const foundProducts = await prisma.product.findMany({
        where: { id: { in: targetIds } },
        select: { id: true },
      });
      if (foundProducts.length !== targetIds.length) {
        return NextResponse.json({ error: "Produk pengganti tidak ditemukan" }, { status: 400 });
      }
      await prisma.$transaction(
        swapList.map((s) => {
          const orig = order.items.find((i) => i.id === s.itemId)!;
          return prisma.outboundOrderItem.update({
            where: { id: s.itemId },
            data: {
              productId: s.newProductId,
              originalProductId: orig.originalProductId ?? orig.productId,
            },
          });
        })
      );
      // Refresh items after swap
      const refreshed = await prisma.outboundOrderItem.findMany({
        where: { outboundOrderId: order.id },
        include: { product: { select: { id: true, sku: true, name: true } } },
      });
      order.items = refreshed as typeof order.items;
    }

    // Record outflow for each item (using possibly-swapped productId) and mark as scanned.
    // Wrap dalam transaction biar atomic: kalau fail di tengah, semua outflow dirollback
    // dan order tetap PENDING (bisa retry tanpa risiko double-outflow).
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    await prisma.$transaction(async (tx) => {
      for (const item of order.items) {
        await recordOutflow(item.productId, order.warehouseId, now, item.quantity, tx);
      }
      await tx.outboundOrder.update({
        where: { id: order.id },
        data: {
          status: "SCANNED",
          scannedAt: now,
          scannedById: userId,
          packedByName: cleanPacker,
          orderDate: today,
        },
      });
    }, {
      timeout: 30_000,
      maxWait: 5_000,
    });

    return NextResponse.json({
      success: true,
      order: {
        resi: order.resi,
        channel: order.channel,
        warehouse: order.warehouse.name,
        scannedAt: now,
        items: order.items.map((i) => ({
          sku: i.product.sku,
          name: i.product.name,
          quantity: i.quantity,
        })),
      },
    });
  } catch (error) {
    console.error("Packing scan error:", error);
    return NextResponse.json(
      { error: "Scan gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

/**
 * GET /api/packing-scan — List outbound orders with filters
 */
export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") ?? "PENDING";
    const warehouseId = scopedWarehouseId(access, searchParams.get("warehouseId"));
    const channel = searchParams.get("channel");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const packedByName = searchParams.get("packedByName");
    const swapOnly = searchParams.get("swapOnly") === "true";
    const search = searchParams.get("search") ?? "";
    const page = parseInt(searchParams.get("page") ?? "1");
    const limit = parseInt(searchParams.get("limit") ?? "50");

    const where: Record<string, unknown> = { status };
    if (warehouseId) where.warehouseId = warehouseId;
    if (channel) where.channel = channel;
    if (packedByName) where.packedByName = packedByName;
    if (search) where.resi = { contains: search, mode: "insensitive" };
    if (dateFrom || dateTo) {
      const range: Record<string, Date> = {};
      if (dateFrom) range.gte = new Date(dateFrom);
      if (dateTo) {
        // inclusive end-of-day
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        range.lte = end;
      }
      // Untuk SCANNED, filter pakai scannedAt (kapan di-pack).
      // Untuk lainnya pakai orderDate.
      if (status === "SCANNED") where.scannedAt = range;
      else where.orderDate = range;
    }
    if (swapOnly) {
      where.items = { some: { originalProductId: { not: null } } };
    }

    const orderBy = status === "SCANNED"
      ? { scannedAt: "desc" as const }
      : { createdAt: "desc" as const };

    const [orders, total] = await Promise.all([
      prisma.outboundOrder.findMany({
        where,
        include: {
          items: {
            include: {
              product: { select: { sku: true, name: true } },
              originalProduct: { select: { sku: true, name: true } },
            },
          },
          warehouse: { select: { name: true } },
        },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.outboundOrder.count({ where }),
    ]);

    return NextResponse.json({
      orders,
      total,
      totalPages: Math.ceil(total / limit),
      page,
    });
  } catch (error) {
    console.error("Packing scan list error:", error);
    return NextResponse.json({ error: "Gagal memuat data" }, { status: 500 });
  }
}
