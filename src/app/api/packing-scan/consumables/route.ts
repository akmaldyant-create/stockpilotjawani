import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess, scopedWarehouseId } from "@/lib/access";
import { can } from "@/lib/permissions";
import { canScanPacking, isWarehouseScopedRole } from "@/lib/roles";
import { InsufficientStockError, recordOutflow } from "@/lib/stock-mutation";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import {
  addDaysToDateStr,
  buildConsumableUsageRef,
  CONSUMABLE_MAX_BACKDATE_DAYS,
  CONSUMABLE_USAGE_REF_PREFIX,
  parseConsumableUsageDateFromRef,
  parseWibDateString,
  todayWibDateStr,
  validateConsumableUsageItems,
  validateWriteDateWindow,
} from "@/domains/packing/consumable-usage";

export const dynamic = "force-dynamic";

type Shortage = { productId: string; required: number; available: number };

class ShortStockError extends Error {
  items: Shortage[];
  constructor(items: Shortage[]) {
    super("Stok kemasan tidak cukup");
    this.name = "ShortStockError";
    this.items = items;
  }
}

function resolveScope(
  access: NonNullable<Awaited<ReturnType<typeof getAccess>>>,
  requestedWarehouseId: string | null,
) {
  const warehouseScoped = isWarehouseScopedRole(access) && !can(access, "warehouse.all");
  if (warehouseScoped && !access.warehouseId) {
    return { error: NextResponse.json({ error: "Akun gudang belum memiliki penugasan gudang" }, { status: 403 }) };
  }
  try {
    const resolvedId = scopedWarehouseId(access, requestedWarehouseId);
    return { warehouseScoped, resolvedId };
  } catch {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
}

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const parsedDate = parseWibDateString(searchParams.get("date"));
    if (!parsedDate.ok) {
      return NextResponse.json({ error: parsedDate.error }, { status: 400 });
    }
    const { value: dateInfo } = parsedDate;

    const scope = resolveScope(access, searchParams.get("warehouseId"));
    if (scope.error) return scope.error;

    const warehouses = await prisma.warehouse.findMany({
      where: {
        isActive: true,
        ...(scope.warehouseScoped && scope.resolvedId ? { id: scope.resolvedId } : {}),
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });

    if (warehouses.length === 0) {
      return NextResponse.json({ error: "Gudang aktif tidak ditemukan" }, { status: 404 });
    }

    const activeWarehouse = (scope.resolvedId
      ? warehouses.find((w) => w.id === scope.resolvedId)
      : warehouses[0]) ?? null;

    if (!activeWarehouse) {
      return NextResponse.json({ error: "Gudang tidak ditemukan" }, { status: 404 });
    }

    const consumableProducts = await prisma.product.findMany({
      where: { isActive: true, isConsumable: true },
      orderBy: [{ name: "asc" }, { sku: "asc" }],
      select: { id: true, sku: true, name: true, unit: true, category: true },
    });

    const productIds = consumableProducts.map((p) => p.id);

    const [inventoryRows, mutationRows, scannedOrdersCount, movementLogs] = await Promise.all([
      productIds.length > 0
        ? prisma.inventory.findMany({
            where: { warehouseId: activeWarehouse.id, productId: { in: productIds } },
            select: { productId: true, quantity: true },
          })
        : Promise.resolve([]),
      productIds.length > 0
        ? prisma.stockMutation.findMany({
            where: {
              warehouseId: activeWarehouse.id,
              productId: { in: productIds },
              date: dateInfo.localDate,
            },
            select: { productId: true, outQty: true },
          })
        : Promise.resolve([]),
      prisma.outboundOrder.count({
        where: {
          status: "SCANNED",
          warehouseId: activeWarehouse.id,
          scannedAt: { gte: dateInfo.startUtc, lt: dateInfo.endUtcExclusive },
        },
      }),
      prisma.stockMovement.findMany({
        where: {
          warehouseId: activeWarehouse.id,
          type: "OUT",
          reference: { startsWith: CONSUMABLE_USAGE_REF_PREFIX },
        },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: {
          id: true,
          quantity: true,
          note: true,
          reference: true,
          createdAt: true,
          product: { select: { sku: true, name: true, unit: true } },
          user: { select: { name: true } },
        },
      }),
    ]);

    const stockByProduct = new Map(inventoryRows.map((r) => [r.productId, r.quantity]));
    const usedByProduct = new Map(mutationRows.map((r) => [r.productId, r.outQty]));

    const maxWriteDate = todayWibDateStr();
    const minWriteDate = addDaysToDateStr(maxWriteDate, -CONSUMABLE_MAX_BACKDATE_DAYS);

    return NextResponse.json({
      date: dateInfo.dateStr,
      minWriteDate,
      maxWriteDate,
      warehouseId: activeWarehouse.id,
      warehouseName: activeWarehouse.name,
      warehouseScoped: scope.warehouseScoped,
      warehouses,
      scannedOrdersCount,
      items: consumableProducts.map((p) => ({
        productId: p.id,
        sku: p.sku,
        name: p.name,
        unit: p.unit,
        category: p.category,
        stock: stockByProduct.get(p.id) ?? 0,
        usedOnDate: usedByProduct.get(p.id) ?? 0,
      })),
      logs: movementLogs.map((log) => ({
        id: log.id,
        usageDate: parseConsumableUsageDateFromRef(log.reference),
        createdAt: log.createdAt.toISOString(),
        userName: log.user?.name ?? "-",
        sku: log.product.sku,
        name: log.product.name,
        unit: log.product.unit,
        quantity: log.quantity,
        note: log.note,
      })),
    });
  } catch (error) {
    console.error("Consumables GET error:", error);
    return NextResponse.json({ error: "Gagal memuat data pemakaian kemasan" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const body = (await request.json().catch(() => null)) as {
      warehouseId?: string;
      date?: string;
      note?: string;
      items?: unknown;
    } | null;

    const parsedDate = parseWibDateString(body?.date);
    if (!parsedDate.ok) {
      return NextResponse.json({ error: parsedDate.error }, { status: 400 });
    }
    const dateWindow = validateWriteDateWindow(parsedDate.value.dateStr);
    if (!dateWindow.ok) {
      return NextResponse.json({ error: dateWindow.error }, { status: 400 });
    }

    const requestedWh = typeof body?.warehouseId === "string" ? body.warehouseId.trim() : null;
    const scope = resolveScope(access, requestedWh);
    if (scope.error) return scope.error;
    const targetWarehouseId = scope.resolvedId;
    if (!targetWarehouseId) {
      return NextResponse.json({ error: "Gudang wajib dipilih" }, { status: 400 });
    }

    const warehouse = await prisma.warehouse.findFirst({
      where: { id: targetWarehouseId, isActive: true },
      select: { id: true, name: true },
    });
    if (!warehouse) {
      return NextResponse.json({ error: "Gudang aktif tidak ditemukan" }, { status: 404 });
    }

    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const candidateIds = [
      ...new Set(
        rawItems
          .map((item) =>
            item && typeof item === "object" && typeof (item as { productId?: unknown }).productId === "string"
              ? (item as { productId: string }).productId.trim()
              : "",
          )
          .filter(Boolean),
      ),
    ];

    const products = candidateIds.length > 0
      ? await prisma.product.findMany({
          where: { id: { in: candidateIds } },
          select: { id: true, sku: true, name: true, isActive: true, isConsumable: true },
        })
      : [];
    const productById = new Map(products.map((p) => [p.id, p]));
    const validated = validateConsumableUsageItems(rawItems, productById);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const cleanNote = typeof body?.note === "string" && body.note.trim() ? body.note.trim().slice(0, 300) : null;
    const reference = buildConsumableUsageRef(parsedDate.value.dateStr);

    try {
      await prisma.$transaction(async (tx) => {
        const invRows = await tx.inventory.findMany({
          where: {
            warehouseId: warehouse.id,
            productId: { in: validated.items.map((it) => it.productId) },
          },
          select: { productId: true, quantity: true },
        });
        const availByProduct = new Map(invRows.map((row) => [row.productId, row.quantity]));
        const shortages: Shortage[] = validated.items
          .filter((it) => (availByProduct.get(it.productId) ?? 0) < it.quantity)
          .map((it) => ({
            productId: it.productId,
            required: it.quantity,
            available: availByProduct.get(it.productId) ?? 0,
          }));
        if (shortages.length > 0) {
          throw new ShortStockError(shortages);
        }

        for (const item of validated.items) {
          await recordOutflow(item.productId, warehouse.id, parsedDate.value.localDate, item.quantity, tx);
        }

        await tx.stockMovement.createMany({
          data: validated.items.map((item) => ({
            productId: item.productId,
            warehouseId: warehouse.id,
            userId: access.userId,
            type: "OUT",
            quantity: item.quantity,
            reference,
            note: cleanNote,
          })),
        });
      }, { timeout: 30_000, maxWait: 5_000 });
    } catch (err) {
      if (err instanceof ShortStockError || err instanceof InsufficientStockError) {
        const rawShort: Shortage[] = err instanceof ShortStockError
          ? err.items
          : [{ productId: err.productId, required: err.requested, available: 0 }];
        return NextResponse.json({
          error: "Stok kemasan tidak cukup — terima PO kemasan dulu sebelum catat keluar",
          shortages: rawShort.map((s) => ({
            sku: productById.get(s.productId)?.sku ?? s.productId,
            name: productById.get(s.productId)?.name ?? null,
            required: s.required,
            available: s.available,
          })),
        }, { status: 409 });
      }
      throw err;
    }

    invalidateRopCache();

    const totalQty = validated.items.reduce((sum, item) => sum + item.quantity, 0);
    return NextResponse.json({
      success: true,
      date: parsedDate.value.dateStr,
      warehouseId: warehouse.id,
      warehouseName: warehouse.name,
      totalQty,
      itemsRecorded: validated.items.length,
    }, { status: 201 });
  } catch (error) {
    console.error("Consumables POST error:", error);
    return NextResponse.json({ error: "Gagal menyimpan pemakaian kemasan" }, { status: 500 });
  }
}
