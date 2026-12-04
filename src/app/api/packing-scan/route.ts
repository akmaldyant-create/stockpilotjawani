import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordOutflow, InsufficientStockError } from "@/lib/stock-mutation";
import { getAccess } from "@/lib/access";
import { canScanPacking, isWarehouseScopedRole } from "@/lib/roles";
import { isStockGateOn } from "@/lib/stock-gate";
import { markInputMengantarAllocationPacked } from "@/lib/input-mengantar-cycle";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import { loadAccountPackingWarehouse } from "@/lib/packing-account-warehouse";
import { packingListWarehouseWhere, resolveScanWarehouse } from "@/lib/packing-scan-warehouse";
import { resolvePackerName } from "@/domains/packing/packer-name";

type Shortage = { productId: string; required: number; available: number };
class ShortStockError extends Error {
  items: Shortage[];
  constructor(items: Shortage[]) {
    super("Stok tidak cukup");
    this.name = "ShortStockError";
    this.items = items;
  }
}

class AlreadyScannedError extends Error {
  constructor() {
    super("Resi sudah di-scan sebelumnya");
    this.name = "AlreadyScannedError";
  }
}

/**
 * POST /api/packing-scan — Scan resi barcode, confirm packing, record outflow
 */
export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { resi, packedByName, swaps } = await request.json() as {
      resi?: string;
      packedByName?: string;
      swaps?: { itemId: string; newProductId: string }[];
    };
    const cleanResi = (resi ?? "").replace(/^'/, "").trim();
    const cleanPacker = resolvePackerName(packedByName, access.userName);
    const swapList = Array.isArray(swaps) ? swaps.filter((s) => s?.itemId && s?.newProductId) : [];

    if (!cleanResi) {
      return NextResponse.json({ error: "Resi tidak boleh kosong" }, { status: 400 });
    }
    if (!cleanPacker) {
      return NextResponse.json({ error: "Nama akun packer belum diatur" }, { status: 400 });
    }

    const order = await prisma.outboundOrder.findUnique({
      where: { resi: cleanResi },
      include: {
        items: { include: { product: { select: { id: true, sku: true, name: true } } } },
        warehouse: { select: { id: true, name: true } },
      },
    });

    if (!order) {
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

    const accountWarehouse = await loadAccountPackingWarehouse(access);
    const decision = resolveScanWarehouse({
      role: access,
      accountWarehouseId: accountWarehouse?.id ?? null,
      accountWarehouseName: accountWarehouse?.name ?? null,
      orderWarehouseId: order.warehouseId,
      orderWarehouseName: order.warehouse?.name ?? null,
      channel: order.channel,
    });
    if (!decision.ok) {
      return NextResponse.json({ error: decision.error }, { status: 409 });
    }
    const deductWarehouseId = decision.warehouseId;
    const deductWarehouseName = accountWarehouse?.id === deductWarehouseId
      ? accountWarehouse.name
      : (order.warehouse?.name ?? accountWarehouse?.name ?? "gudang");

    const userId = access.userId;
    // Hard gate stok: barang ga boleh keluar kalau stok ga cukup (block outflow yang
    // bikin Inventory minus). Resolusi: terima PO dulu → stok naik → baru bisa pack.
    // Toggle runtime via switch di halaman Stok (KV); env STOCK_GATE=off = kill-switch deploy.
    const gateOn = await isStockGateOn();

    // Validasi swap (read-only) di luar transaksi.
    if (swapList.length > 0) {
      const itemIds = new Set(order.items.map((i) => i.id));
      for (const s of swapList) {
        if (!itemIds.has(s.itemId)) {
          return NextResponse.json({ error: "Item swap tidak valid" }, { status: 400 });
        }
      }
      const targetIds = [...new Set(swapList.map((s) => s.newProductId))];
      const foundProducts = await prisma.product.findMany({
        where: { id: { in: targetIds } },
        select: { id: true },
      });
      if (foundProducts.length !== targetIds.length) {
        return NextResponse.json({ error: "Produk pengganti tidak ditemukan" }, { status: 400 });
      }
    }

    // Item efektif (post-swap) dihitung in-memory → dipakai utk outflow + cek stok.
    const swapByItemId = new Map(swapList.map((s) => [s.itemId, s.newProductId]));
    const effItems = order.items.map((i) => ({
      id: i.id,
      productId: swapByItemId.get(i.id) ?? i.productId,
      originalProductId: i.originalProductId ?? i.productId,
      quantity: i.quantity,
      swapped: swapByItemId.has(i.id),
    }));
    const needByProduct = new Map<string, number>();
    for (const it of effItems) needByProduct.set(it.productId, (needByProduct.get(it.productId) ?? 0) + it.quantity);

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // Semua dalam SATU transaction: swap write + cek stok + outflow + mark scanned.
    // Kalau ke-block di tengah → semuanya rollback (termasuk swap), order tetap PENDING.
    try {
      await prisma.$transaction(async (tx) => {
        // Klaim dulu. Scan kedua menunggu kunci ini, lalu dapat 0 baris dan tidak memotong stok.
        const claimed = await tx.outboundOrder.updateMany({
          where: { id: order.id, status: "PENDING", warehouseId: order.warehouseId },
          data: {
            status: "SCANNED",
            warehouseId: deductWarehouseId,
            scannedAt: now,
            scannedById: userId,
            packedByName: cleanPacker,
            orderDate: today,
          },
        });
        if (claimed.count !== 1) throw new AlreadyScannedError();

        for (const it of effItems) {
          if (it.swapped) {
            await tx.outboundOrderItem.update({
              where: { id: it.id },
              data: { productId: it.productId, originalProductId: it.originalProductId },
            });
          }
        }

        // Pre-check stok semua produk biar pesan error lengkap (semua SKU yg kurang).
        if (gateOn) {
          const invs = await tx.inventory.findMany({
            where: { warehouseId: deductWarehouseId, productId: { in: [...needByProduct.keys()] } },
            select: { productId: true, quantity: true },
          });
          const availMap = new Map(invs.map((i) => [i.productId, i.quantity]));
          const short = [...needByProduct.entries()]
            .filter(([pid, need]) => (availMap.get(pid) ?? 0) < need)
            .map(([pid, need]) => ({ productId: pid, required: need, available: availMap.get(pid) ?? 0 }));
          if (short.length > 0) throw new ShortStockError(short);
        }

        for (const it of effItems) {
          await recordOutflow(it.productId, deductWarehouseId, now, it.quantity, tx, { allowNegative: !gateOn });
        }
        // `resi` adalah jembatan Input Mengantar ↔ Packing. Menutup alokasi di transaksi
        // yang sama mencegah kapasitas terlepas kalau outflow/mark SCANNED gagal di tengah.
        await markInputMengantarAllocationPacked(tx, order.resi, now);
      }, { timeout: 30_000, maxWait: 5_000 });
    } catch (err) {
      if (err instanceof AlreadyScannedError) {
        return NextResponse.json({ error: "Resi sudah di-scan sebelumnya" }, { status: 409 });
      }
      if (err instanceof ShortStockError || err instanceof InsufficientStockError) {
        const short: Shortage[] = err instanceof ShortStockError
          ? err.items
          : [{ productId: err.productId, required: err.requested, available: 0 }];
        const pids = short.map((s) => s.productId);
        const [prods, paidPOs] = await Promise.all([
          prisma.product.findMany({ where: { id: { in: pids } }, select: { id: true, sku: true, name: true } }),
          prisma.purchaseOrder.findMany({
            where: { status: "PAID", items: { some: { productId: { in: pids } } } },
            select: { poNumber: true, items: { select: { productId: true } } },
          }),
        ]);
        const byId = new Map(prods.map((p) => [p.id, p]));
        const poByProduct = new Map<string, string>();
        for (const po of paidPOs) {
          for (const it of po.items) {
            if (pids.includes(it.productId) && !poByProduct.has(it.productId)) poByProduct.set(it.productId, po.poNumber);
          }
        }
        return NextResponse.json({
          error: "Stok kurang — terima PO dulu biar stok nambah, baru bisa pack",
          action: "RECEIVE_PO",
          shortages: short.map((s) => ({
            sku: byId.get(s.productId)?.sku ?? s.productId,
            name: byId.get(s.productId)?.name ?? null,
            required: s.required,
            available: s.available,
            poNumber: poByProduct.get(s.productId) ?? null,
          })),
        }, { status: 409 });
      }
      throw err;
    }

    invalidateRopCache();

    return NextResponse.json({
      success: true,
      order: {
        resi: order.resi,
        channel: order.channel,
        warehouse: deductWarehouseName,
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
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") ?? "PENDING";
    const warehouseId = searchParams.get("warehouseId");
    const channel = searchParams.get("channel");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const packedByName = searchParams.get("packedByName");
    const swapOnly = searchParams.get("swapOnly") === "true";
    const search = searchParams.get("search") ?? "";
    const page = parseInt(searchParams.get("page") ?? "1");
    const limit = parseInt(searchParams.get("limit") ?? "50");

    const where: Record<string, unknown> = { status };
    const warehouseScoped = isWarehouseScopedRole(access);
    const warehouseWhere = packingListWarehouseWhere({
      role: access,
      staffWarehouseId: warehouseScoped ? access.warehouseId : null,
      requestedWarehouseId: warehouseScoped ? null : warehouseId,
      status,
    });
    if (warehouseWhere) Object.assign(where, warehouseWhere);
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
              product: { select: { id: true, sku: true, name: true } },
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
