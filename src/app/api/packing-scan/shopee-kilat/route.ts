import { NextRequest, NextResponse } from "next/server";
import type { Prisma, ShopeeKilatStatus } from "@prisma/client";
import { getAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canScanPacking, isWarehouseScopedRole } from "@/lib/roles";
import { loadAccountPackingWarehouse } from "@/lib/packing-account-warehouse";
import { resolvePackerName } from "@/domains/packing/packer-name";
import { scanSendShopeeKilatParcel } from "@/domains/shopee-kilat/scan-send";
import {
  consignmentAgeDays,
  isShopeeKilatWarehouseName,
  SHOPEE_KILAT_AGING_WARNING_DAYS,
} from "@/lib/shopee-kilat";

const VALID_STATUS_GROUPS = new Set([
  "PENDING_SEND",
  "IN_CONSIGNMENT",
  "SOLD",
  "RETURNED",
  "ALL",
]);

function statusFilterWhere(statusGroup: string): Prisma.ShopeeKilatParcelWhereInput | null {
  if (statusGroup === "PENDING_SEND") return { status: "PENDING_SEND" };
  if (statusGroup === "IN_CONSIGNMENT") return { status: "IN_CONSIGNMENT" };
  if (statusGroup === "SOLD") return { status: "SOLD" };
  if (statusGroup === "RETURNED") {
    return { status: { in: ["RETURNED_UNSOLD", "RETURNED_RTS"] } };
  }
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const rawGroup = (searchParams.get("status") ?? "IN_CONSIGNMENT").toUpperCase();
    const statusGroup = VALID_STATUS_GROUPS.has(rawGroup) ? rawGroup : "IN_CONSIGNMENT";
    const warehouseId = searchParams.get("warehouseId")?.trim() || "";
    const search = (searchParams.get("search") ?? "").trim();
    const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") ?? "50", 10) || 50));

    const scoped = isWarehouseScopedRole(access);
    if (scoped && !access.warehouseId) {
      return NextResponse.json({
        parcels: [],
        total: 0,
        page: 1,
        totalPages: 1,
        stats: { pendingSend: 0, inConsignment: 0, agingWarning: 0, sold: 0, returned: 0 },
        warehouses: [],
      });
    }

    const and: Prisma.ShopeeKilatParcelWhereInput[] = [];
    const statusWhere = statusFilterWhere(statusGroup);
    if (statusWhere) and.push(statusWhere);

    if (scoped && access.warehouseId) {
      if (statusGroup === "PENDING_SEND") {
        and.push({ status: "PENDING_SEND" });
      } else {
        and.push({
          OR: [
            { status: "PENDING_SEND" },
            { fromWarehouseId: access.warehouseId },
            { returnWarehouseId: access.warehouseId },
          ],
        });
      }
    } else if (warehouseId && warehouseId !== "all") {
      and.push({
        OR: [{ fromWarehouseId: warehouseId }, { returnWarehouseId: warehouseId }],
      });
    }

    if (search) {
      and.push({
        OR: [
          { resi: { contains: search, mode: "insensitive" } },
          { reservationNo: { contains: search, mode: "insensitive" } },
          { shopeeOrderNo: { contains: search, mode: "insensitive" } },
          { skuInduk: { contains: search, mode: "insensitive" } },
        ],
      });
    }

    const where: Prisma.ShopeeKilatParcelWhereInput = and.length > 0 ? { AND: and } : {};
    const orderBy: Prisma.ShopeeKilatParcelOrderByWithRelationInput[] =
      statusGroup === "IN_CONSIGNMENT"
        ? [{ sentAt: "asc" }, { createdAt: "desc" }]
        : [{ updatedAt: "desc" }];

    const scopeStatsWhere: Prisma.ShopeeKilatParcelWhereInput =
      scoped && access.warehouseId
        ? { OR: [{ fromWarehouseId: access.warehouseId }, { returnWarehouseId: access.warehouseId }] }
        : {};
    const agingCutoff = new Date(Date.now() - SHOPEE_KILAT_AGING_WARNING_DAYS * 86_400_000);

    const [
      rows,
      total,
      pendingSend,
      inConsignment,
      agingWarning,
      sold,
      returned,
      allWarehouses,
    ] = await Promise.all([
      prisma.shopeeKilatParcel.findMany({
        where,
        include: {
          fromWarehouse: { select: { id: true, name: true } },
          returnWarehouse: { select: { id: true, name: true } },
          items: { include: { product: { select: { id: true, sku: true, name: true } } } },
        },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.shopeeKilatParcel.count({ where }),
      prisma.shopeeKilatParcel.count({ where: { status: "PENDING_SEND" } }),
      prisma.shopeeKilatParcel.count({
        where: { AND: [{ status: "IN_CONSIGNMENT" }, scopeStatsWhere] },
      }),
      prisma.shopeeKilatParcel.count({
        where: {
          AND: [
            { status: "IN_CONSIGNMENT", sentAt: { lte: agingCutoff } },
            scopeStatsWhere,
          ],
        },
      }),
      prisma.shopeeKilatParcel.count({
        where: { AND: [{ status: "SOLD" }, scopeStatsWhere] },
      }),
      prisma.shopeeKilatParcel.count({
        where: {
          AND: [
            { status: { in: ["RETURNED_UNSOLD", "RETURNED_RTS"] as ShopeeKilatStatus[] } },
            scopeStatsWhere,
          ],
        },
      }),
      prisma.warehouse.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const physicalWarehouses = allWarehouses.filter((w) => !isShopeeKilatWarehouseName(w.name));
    const visibleWarehouses =
      scoped && access.warehouseId
        ? physicalWarehouses.filter((w) => w.id === access.warehouseId)
        : physicalWarehouses;

    const now = new Date();
    const parcels = rows.map((r) => ({
      id: r.id,
      resi: r.resi,
      reservationNo: r.reservationNo,
      skuInduk: r.skuInduk,
      namaVariasi: r.namaVariasi,
      status: r.status,
      shopeeOrderNo: r.shopeeOrderNo,
      fromWarehouse: r.fromWarehouse?.name ?? null,
      returnWarehouse: r.returnWarehouse?.name ?? null,
      packedByName: r.packedByName,
      uploadedAt: r.uploadedAt.toISOString(),
      sentAt: r.sentAt?.toISOString() ?? null,
      soldAt: r.soldAt?.toISOString() ?? null,
      returnedAt: r.returnedAt?.toISOString() ?? null,
      ageDays: r.status === "IN_CONSIGNMENT" ? consignmentAgeDays(r.sentAt, now) : null,
      items: r.items.map((i) => ({
        sku: i.product.sku,
        name: i.product.name,
        quantity: i.quantity,
      })),
    }));

    return NextResponse.json({
      parcels,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      stats: { pendingSend, inConsignment, agingWarning, sold, returned },
      warehouses: visibleWarehouses,
    });
  } catch (error) {
    console.error("Shopee Kilat list error:", error);
    return NextResponse.json({ error: "Gagal memuat data Shopee Kilat" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const body = (await request.json()) as {
      resi?: string;
      fromWarehouseId?: string;
      packedByName?: string;
    };
    const cleanPacker = resolvePackerName(body.packedByName, access.userName);
    if (!cleanPacker) {
      return NextResponse.json({ error: "Nama akun packer belum diatur" }, { status: 400 });
    }

    let fromWarehouseId = "";
    if (isWarehouseScopedRole(access)) {
      fromWarehouseId = access.warehouseId ?? "";
    } else if (body.fromWarehouseId?.trim()) {
      fromWarehouseId = body.fromWarehouseId.trim();
    } else {
      const accountWh = await loadAccountPackingWarehouse(access);
      fromWarehouseId = accountWh?.id ?? "";
    }

    if (!fromWarehouseId) {
      return NextResponse.json({ error: "Gudang pengirim belum ditentukan" }, { status: 400 });
    }

    const result = await scanSendShopeeKilatParcel({
      resiRaw: body.resi ?? "",
      fromWarehouseId,
      userId: access.userId,
      packedByName: cleanPacker,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, shortages: result.shortages },
        { status: result.status },
      );
    }

    return NextResponse.json({ success: true, parcel: result.parcel });
  } catch (error) {
    console.error("Shopee Kilat scan send error:", error);
    return NextResponse.json(
      { error: "Scan kirim gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}
