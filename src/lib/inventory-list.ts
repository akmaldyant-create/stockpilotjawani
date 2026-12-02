import { Prisma } from "@prisma/client";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { can, type RoleLike } from "@/lib/permissions";
import { DEFAULT_PAGE_SIZE, paginationMeta, parsePositiveInt } from "@/lib/pagination";
import { isWarehouseScopedRole } from "@/lib/roles";
import {
  parseInventorySortDir,
  parseInventorySortKey,
  type InventoryListRow,
  type InventorySortDir,
  type InventorySortKey,
} from "@/lib/inventory-sort";

export const INVENTORY_MAX_PAGE_SIZE = 200;

export const inventorySelect = {
  id: true,
  quantity: true,
  product: { select: { id: true, sku: true, name: true, category: true, unit: true } },
  warehouse: { select: { id: true, name: true } },
} as const;

const NO_STORE = { "Cache-Control": "private, no-store" };

export function inventoryListHeaders() {
  return NO_STORE;
}

export function inventoryWhere(warehouseId: string | null, search: string): Prisma.InventoryWhereInput {
  return {
    ...(warehouseId && warehouseId !== "all" ? { warehouseId } : {}),
    product: {
      isActive: true,
      ...(search
        ? {
            OR: [
              { sku: { contains: search, mode: "insensitive" as const } },
              { name: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
  };
}

type SortableKey = Exclude<InventorySortKey, "status">;

/** Kolom orderBy mengikuti compareInventoryRows. Status tidak lewat sini — pakai CASE SQL. */
export function inventoryOrderBy(
  sortKey: SortableKey,
  sortDir: InventorySortDir,
): Prisma.InventoryOrderByWithRelationInput[] {
  const nameTiebreak: Prisma.InventoryOrderByWithRelationInput = { product: { name: "asc" } };
  const idTiebreak: Prisma.InventoryOrderByWithRelationInput = { id: "asc" };
  switch (sortKey) {
    case "sku":
      return [{ product: { sku: sortDir } }, nameTiebreak, idTiebreak];
    case "name":
      return [{ product: { name: sortDir } }, idTiebreak];
    case "warehouse":
      return [{ warehouse: { name: sortDir } }, nameTiebreak, idTiebreak];
    case "category":
      return [
        {
          product: {
            category: { sort: sortDir, nulls: sortDir === "asc" ? "first" : "last" },
          },
        },
        nameTiebreak,
        idTiebreak,
      ];
    case "quantity":
      return [{ quantity: sortDir }, nameTiebreak, idTiebreak];
  }
}

/**
 * Rank status: 0 jika qty = 0, 1 jika qty < 10, selainnya 2.
 * Tiebreak nama ASC lalu id ASC.
 */
export function inventoryStatusIdQuery(args: {
  warehouseId: string | null;
  search: string;
  sortDir: InventorySortDir;
  limit: number;
  skip: number;
}): Prisma.Sql {
  const warehouseSql =
    args.warehouseId && args.warehouseId !== "all"
      ? Prisma.sql`AND i."warehouseId" = ${args.warehouseId}`
      : Prisma.empty;
  const searchSql = args.search
    ? Prisma.sql`AND (p.sku ILIKE ${"%" + args.search + "%"} OR p.name ILIKE ${"%" + args.search + "%"})`
    : Prisma.empty;
  const direction = Prisma.raw(args.sortDir === "asc" ? "ASC" : "DESC");
  return Prisma.sql`
    SELECT i.id
    FROM "Inventory" i
    INNER JOIN "Product" p ON p.id = i."productId"
    WHERE p."isActive" = true
    ${warehouseSql}
    ${searchSql}
    ORDER BY CASE
      WHEN i.quantity = 0 THEN 0
      WHEN i.quantity < 10 THEN 1
      ELSE 2
    END ${direction},
    p.name ASC,
    i.id ASC
    LIMIT ${args.limit} OFFSET ${args.skip}
  `;
}

export type InventoryListDb = {
  inventory: {
    count(args: { where: Prisma.InventoryWhereInput }): Promise<number>;
    findMany(args: {
      where: Prisma.InventoryWhereInput;
      select: typeof inventorySelect;
      orderBy?: Prisma.InventoryOrderByWithRelationInput | Prisma.InventoryOrderByWithRelationInput[];
      skip?: number;
      take?: number;
    }): Promise<InventoryListRow[]>;
  };
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
};

export type InventoryListPayload =
  | { mode: "rows"; rows: InventoryListRow[] }
  | {
      mode: "page";
      data: InventoryListRow[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      negativeCount: number;
    };

function isPaginated(searchParams: URLSearchParams) {
  return searchParams.has("page") || searchParams.has("limit");
}

export type ScopedInventorySubject = RoleLike & {
  warehouseId: string | null;
  allowedFeatures?: readonly string[];
};

export function resolveScopedInventoryParams(
  access: ScopedInventorySubject,
  searchParams: URLSearchParams,
): { ok: true; params: URLSearchParams } | { ok: false; status: 403 } {
  const features = effectiveFeatures(
    access,
    access.allowedFeatures ? [...access.allowedFeatures] : undefined,
  );
  if (!canAccessPath(features, "/api/inventory", "GET")) {
    return { ok: false, status: 403 };
  }
  const params = new URLSearchParams(searchParams);
  if (isWarehouseScopedRole(access) && !can(access, "warehouse.all")) {
    if (!access.warehouseId) {
      return { ok: false, status: 403 };
    }
    params.set("warehouseId", access.warehouseId);
  }
  return { ok: true, params };
}

export async function loadInventoryList(
  db: InventoryListDb,
  searchParams: URLSearchParams,
): Promise<InventoryListPayload> {
  const warehouseId = searchParams.get("warehouseId");
  const search = searchParams.get("search") ?? "";
  const where = inventoryWhere(warehouseId, search);

  if (!isPaginated(searchParams)) {
    const rows = await db.inventory.findMany({
      where,
      select: inventorySelect,
      orderBy: { product: { name: "asc" } },
    });
    return { mode: "rows", rows };
  }

  const sortKey = parseInventorySortKey(searchParams.get("sortKey"));
  const sortDir = parseInventorySortDir(searchParams.get("sortDir"));
  const requestedPage = parsePositiveInt(searchParams.get("page"), 1);
  const limit = Math.min(
    INVENTORY_MAX_PAGE_SIZE,
    parsePositiveInt(searchParams.get("limit"), DEFAULT_PAGE_SIZE),
  );
  const [total, negativeCount] = await Promise.all([
    db.inventory.count({ where }),
    db.inventory.count({ where: { AND: [where, { quantity: { lt: 0 } }] } }),
  ]);
  const pagination = paginationMeta(requestedPage, limit, total);

  if (sortKey === "status") {
    const idRows = await db.$queryRaw<Array<{ id: string }>>(
      inventoryStatusIdQuery({
        warehouseId,
        search,
        sortDir,
        limit: pagination.limit,
        skip: pagination.skip,
      }),
    );
    const ids = idRows.map((row) => row.id);
    const rows = ids.length
      ? await db.inventory.findMany({
          where: { id: { in: ids }, product: { isActive: true } },
          select: inventorySelect,
        })
      : [];
    const rank = new Map(ids.map((id, index) => [id, index]));
    const data = [...rows].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    return {
      mode: "page",
      data,
      total: pagination.total,
      page: pagination.page,
      limit: pagination.limit,
      totalPages: pagination.totalPages,
      negativeCount,
    };
  }

  const data = await db.inventory.findMany({
    where,
    select: inventorySelect,
    orderBy: inventoryOrderBy(sortKey, sortDir),
    skip: pagination.skip,
    take: pagination.limit,
  });
  return {
    mode: "page",
    data,
    total: pagination.total,
    page: pagination.page,
    limit: pagination.limit,
    totalPages: pagination.totalPages,
    negativeCount,
  };
}
