import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getAccess } from "@/lib/access";
import { can } from "@/lib/permissions";
import { canManagePo, canViewCost, isWarehouseScopedRole } from "@/lib/roles";

const VALID_STATUSES = new Set(["PENDING_APPROVAL", "APPROVED", "ORDERED", "PAID", "RECEIVED", "CANCELLED"]);

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const allowCost = canViewCost(access);
    const allowReceive = can(access, "po.receive");
    const warehouseOnly = isWarehouseScopedRole(access) && !can(access, "warehouse.all");
    if (!allowCost && !allowReceive) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const statusesParam = searchParams.get("statuses"); // comma-separated e.g. "ORDERED,PAID"
    const singleStatus = searchParams.get("status"); // backwards compat
    const dateFrom = searchParams.get("dateFrom"); // YYYY-MM-DD
    const dateTo = searchParams.get("dateTo"); // YYYY-MM-DD
    const search = (searchParams.get("search") ?? "").trim();
    const page = Math.max(1, parseInt(searchParams.get("page") ?? "1") || 1);
    const limit = Math.max(1, Math.min(200, parseInt(searchParams.get("limit") ?? "50") || 50));
    const skip = (page - 1) * limit;
    const includeStock = searchParams.get("includeStock") === "true"; // attach stok gudang tujuan per item (dipakai halaman approval)
    const warehouseId = searchParams.get("warehouseId");

    if (warehouseOnly && !access.warehouseId) {
      return NextResponse.json({ data: [], total: 0, page, limit, totalPages: 0 });
    }

    const where: Prisma.PurchaseOrderWhereInput = {};
    if (warehouseOnly) where.warehouseId = access.warehouseId!;
    else if (warehouseId) where.warehouseId = warehouseId;

    // Status filter (multiple or single)
    if (statusesParam) {
      const list = statusesParam
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => VALID_STATUSES.has(s)) as Array<
        "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID" | "RECEIVED" | "CANCELLED"
      >;
      if (list.length > 0) where.status = { in: list };
    } else if (singleStatus && VALID_STATUSES.has(singleStatus.toUpperCase())) {
      where.status = singleStatus.toUpperCase() as
        | "PENDING_APPROVAL"
        | "APPROVED"
        | "ORDERED"
        | "PAID"
        | "RECEIVED"
        | "CANCELLED";
    }

    // Date range filter on orderDate
    if (dateFrom || dateTo) {
      const dateFilter: { gte?: Date; lte?: Date } = {};
      if (dateFrom) dateFilter.gte = new Date(dateFrom);
      if (dateTo) {
        const to = new Date(dateTo);
        to.setHours(23, 59, 59, 999);
        dateFilter.lte = to;
      }
      where.orderDate = dateFilter;
    }

    // Search across poNumber, shopeeOrderNo, supplier name, items' product sku/name
    if (search) {
      where.OR = [
        { poNumber: { contains: search, mode: "insensitive" } },
        { shopeeOrderNo: { contains: search, mode: "insensitive" } },
        ...(allowCost ? [{ supplier: { name: { contains: search, mode: "insensitive" as const } } }] : []),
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
      ];
    }

    const include = {
      supplier: allowCost,
      warehouse: { select: { id: true, name: true } },
      items: {
        include: {
          product: { select: { id: true, sku: true, name: true, category: true } },
        },
      },
    };

    const [data, total] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where,
        include,
        orderBy: { orderDate: "desc" },
        skip,
        take: limit,
      }),
      prisma.purchaseOrder.count({ where }),
    ]);

    // Opsional: lampirkan stok saat ini di gudang tujuan tiap item (buat halaman approval).
    let responseData: unknown[] = data;
    if (includeStock) {
      const whIds = [...new Set(data.map((po) => po.warehouseId).filter((w): w is string => !!w))];
      const prodIds = [...new Set(data.flatMap((po) => po.items.map((it) => it.productId)))];
      const invMap = new Map<string, number>();
      if (whIds.length > 0 && prodIds.length > 0) {
        const inv = await prisma.inventory.findMany({
          where: { warehouseId: { in: whIds }, productId: { in: prodIds } },
          select: { warehouseId: true, productId: true, quantity: true },
        });
        for (const r of inv) invMap.set(`${r.warehouseId}:${r.productId}`, r.quantity);
      }
      responseData = data.map((po) => ({
        ...po,
        items: po.items.map((it) => ({
          ...it,
          warehouseStock: po.warehouseId ? invMap.get(`${po.warehouseId}:${it.productId}`) ?? 0 : null,
        })),
      }));
    }

    if (!allowCost) {
      responseData = (responseData as typeof data).map((po) => ({
        ...po,
        supplierId: null,
        supplier: null,
        totalInvoice: null,
        invoiceImageUrl: null,
        paymentProofUrl: null,
        items: po.items.map((it) => ({
          ...it,
          buyPrice: 0,
          adjustedPrice: null,
        })),
      }));
    }

    return NextResponse.json({
      data: responseData,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Purchase orders GET error:", error);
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
    if (!canManagePo(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const body = await request.json();
    const { source, shopeeOrderNo, supplierId, warehouseId, note, expectedDate, totalInvoice, items } = body;

    if (!source || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: "source dan items wajib diisi" },
        { status: 400 }
      );
    }

    // Alur baru: PO dibuat lengkap (harga per SKU + No. Pesanan Shopee + total invoice)
    // karena pesanan sudah di-CO di Shopee, tinggal nunggu approval untuk dibayar.
    if (source === "shopee" && !(shopeeOrderNo && String(shopeeOrderNo).trim())) {
      return NextResponse.json({ error: "No. Pesanan Shopee wajib diisi" }, { status: 400 });
    }
    for (const it of items) {
      if (!(parseFloat(String(it.buyPrice)) > 0)) {
        return NextResponse.json({ error: "Harga beli tiap SKU wajib diisi (> 0)" }, { status: 400 });
      }
      if (!(parseInt(String(it.quantity)) > 0)) {
        return NextResponse.json({ error: "Qty tiap SKU wajib diisi (> 0)" }, { status: 400 });
      }
    }
    const invoice = parseFloat(String(totalInvoice));
    if (!(invoice > 0)) {
      return NextResponse.json({ error: "Total invoice wajib diisi (> 0)" }, { status: 400 });
    }

    // adjustedPrice = harga beli per SKU di-scale proporsional ke total invoice
    // (nyerap selisih ongkir/diskon), sehingga HPP saat barang diterima akurat.
    const totalBuy = items.reduce(
      (s: number, it: { buyPrice: number; quantity: number }) =>
        s + (parseFloat(String(it.buyPrice)) || 0) * (parseInt(String(it.quantity)) || 0),
      0
    );
    const ratio = totalBuy > 0 ? invoice / totalBuy : 1;

    // Generate PO number: PO-YYYYMMDD-XXX
    const today = new Date();
    const dateStr = today.toISOString().slice(0, 10).replace(/-/g, "");
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const todayEnd = new Date(todayStart);
    todayEnd.setDate(todayEnd.getDate() + 1);

    const countToday = await prisma.purchaseOrder.count({
      where: {
        orderDate: { gte: todayStart, lt: todayEnd },
      },
    });
    const seq = String(countToday + 1).padStart(3, "0");
    const poNumber = `PO-${dateStr}-${seq}`;

    const order = await prisma.purchaseOrder.create({
      data: {
        poNumber,
        source,
        status: "PENDING_APPROVAL",
        shopeeOrderNo: source === "shopee" ? String(shopeeOrderNo).trim() : null,
        supplierId: supplierId || null,
        warehouseId: warehouseId || null,
        note: note || null,
        expectedDate: expectedDate ? new Date(expectedDate) : null,
        totalInvoice: invoice,
        items: {
          create: items.map((item: { productId: string; quantity: number; buyPrice: number }) => {
            const bp = parseFloat(String(item.buyPrice)) || 0;
            return {
              productId: item.productId,
              quantity: parseInt(String(item.quantity)),
              buyPrice: bp,
              adjustedPrice: Math.abs(ratio - 1) > 1e-9 ? bp * ratio : null,
            };
          }),
        },
      },
      include: {
        supplier: true,
        warehouse: { select: { id: true, name: true } },
        items: {
          include: {
            product: { select: { id: true, sku: true, name: true, category: true } },
          },
        },
      },
    });

    const { invalidateRopCache } = await import("@/domains/rop/rop-cache");
    const { invalidateSidebarAlertsCache } = await import("@/lib/sidebar-alerts");
    invalidateRopCache();
    invalidateSidebarAlertsCache();
    return NextResponse.json(order, { status: 201 });
  } catch (error) {
    console.error("Create PO error:", error);
    return NextResponse.json({ error: "Gagal membuat PO" }, { status: 500 });
  }
}
