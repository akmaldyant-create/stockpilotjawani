import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import {
  inventoryListHeaders,
  loadInventoryList,
  resolveScopedInventoryParams,
  type InventoryListDb,
} from "@/lib/inventory-list";

export const maxDuration = 10;

type InventoryDeps = {
  getAccess: typeof getAccess;
  db: InventoryListDb;
};

// Tanpa page/limit: array penuh. Transfer Stok mengandalkan Array.isArray.
export async function inventoryResponse(request: NextRequest, deps: InventoryDeps) {
  try {
    const access = await deps.getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const scoped = resolveScopedInventoryParams(access, request.nextUrl.searchParams);
    if (!scoped.ok) {
      return NextResponse.json({ error: "Forbidden" }, { status: scoped.status });
    }

    const result = await loadInventoryList(deps.db, scoped.params);
    if (result.mode === "rows") {
      return NextResponse.json(result.rows, { headers: inventoryListHeaders() });
    }
    return NextResponse.json(
      {
        data: result.data,
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
        negativeCount: result.negativeCount,
      },
      { headers: inventoryListHeaders() },
    );
  } catch (error) {
    console.error("Inventory API error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export function GET(request: NextRequest) {
  return inventoryResponse(request, {
    getAccess,
    db: prisma as unknown as InventoryListDb,
  });
}
