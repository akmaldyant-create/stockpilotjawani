import { NextRequest, NextResponse } from "next/server";
import { queryDirectPg } from "@/lib/cloudflare/direct-pg";
import { dbContext, prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { isWarehouseScopedRole } from "@/lib/roles";
import {
  getCachedActiveWarehouses,
  setCachedActiveWarehouses,
  type ActiveWarehouseRecord,
} from "@/lib/warehouse-cache";

const ACTIVE_WAREHOUSES_SQL = `
  SELECT "id", "name", "city", "address", "isActive", "createdAt", "updatedAt"
  FROM "Warehouse"
  WHERE "isActive" = true
  ORDER BY "name" ASC
`;

async function loadActiveWarehouses(): Promise<ActiveWarehouseRecord[]> {
  const hasAlsDb = Boolean(dbContext.getStore());
  if (!hasAlsDb) {
    const cached = getCachedActiveWarehouses();
    if (cached) return cached;
  }

  const direct = await queryDirectPg<ActiveWarehouseRecord>(
    ACTIVE_WAREHOUSES_SQL,
    [],
    { skip: hasAlsDb },
  );
  const warehouses = direct ?? await prisma.warehouse.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
  });
  if (!hasAlsDb) setCachedActiveWarehouses(warehouses);
  return warehouses;
}

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // ?all=1 → kembalikan semua gudang aktif walau STAFF (dipakai form Transfer Stok untuk
    // memilih gudang TUJUAN yang bukan gudang si staff). Default tetap scoped ke gudang staff.
    const all = new URL(request.url).searchParams.get("all") === "1";
    const scoped = !all && isWarehouseScopedRole(access);
    if (scoped && !access.warehouseId) {
      return NextResponse.json([]);
    }

    const warehouses = await loadActiveWarehouses();
    return NextResponse.json(
      scoped ? warehouses.filter((w) => w.id === access.warehouseId) : warehouses,
    );
  } catch (error) {
    console.error("Warehouses API error:", error);
    return NextResponse.json([], { status: 503 });
  }
}
