import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import {
  parseScalevHistoryScope,
  scalevHistoryColumns,
  type ScalevHistoryScope,
} from "@/lib/scalev-mapping-history";
import { flushPendingScalevSalesForItem } from "@/lib/upload-helpers";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

export const maxDuration = 30;

type MappingBody = {
  itemName?: unknown;
  productId?: unknown;
  qtyPerOrder?: unknown;
  scalevVariantUniqueId?: unknown;
  applyToHistory?: unknown;
  applyFrom?: unknown;
};

type PreparedMapping = {
  itemName: string;
  productId: string;
  qtyPerOrder: number;
  scalevVariantUniqueId: string | null;
  scope: ScalevHistoryScope;
};

function variantIdOf(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function scopeKey(scope: Extract<ScalevHistoryScope, { kind: "set" }>) {
  return `${scope.applyToHistory ? "1" : "0"}|${scope.applyFrom?.toISOString().slice(0, 10) ?? ""}`;
}

function prepareMapping(raw: MappingBody, qtyPerOrder: number):
  | { skip: true }
  | { error: string }
  | { mapping: PreparedMapping } {
  if (!raw.itemName || !raw.productId) return { skip: true };
  if (typeof raw.itemName !== "string" || typeof raw.productId !== "string") {
    return { error: "itemName dan productId wajib" };
  }
  const scope = parseScalevHistoryScope(raw);
  if (scope.kind === "error") return { error: scope.error };
  return {
    mapping: {
      itemName: raw.itemName,
      productId: raw.productId,
      qtyPerOrder,
      scalevVariantUniqueId: variantIdOf(raw.scalevVariantUniqueId),
      scope,
    },
  };
}

function historyByItem(mappings: PreparedMapping[]):
  | { ok: false; error: string }
  | { ok: true; scopes: Map<string, Extract<ScalevHistoryScope, { kind: "set" }>> } {
  const scopes = new Map<string, Extract<ScalevHistoryScope, { kind: "set" }>>();
  for (const mapping of mappings) {
    if (mapping.scope.kind !== "set") continue;
    const previous = scopes.get(mapping.itemName);
    if (previous && scopeKey(previous) !== scopeKey(mapping.scope)) {
      return { ok: false, error: "Pilihan koreksi untuk item yang sama harus sama" };
    }
    scopes.set(mapping.itemName, mapping.scope);
  }
  return { ok: true, scopes };
}

async function writeMappings(mappings: PreparedMapping[]): Promise<
  | { ok: false; error: string }
  | { ok: true; last: unknown }
> {
  const grouped = historyByItem(mappings);
  if (!grouped.ok) return grouped;

  let last: unknown = null;
  for (const mapping of mappings) {
    const history = scalevHistoryColumns(mapping.scope);
    last = await prisma.scalevMapping.upsert({
      where: {
        itemName_productId: { itemName: mapping.itemName, productId: mapping.productId },
      },
      create: {
        itemName: mapping.itemName,
        productId: mapping.productId,
        qtyPerOrder: mapping.qtyPerOrder,
        scalevVariantUniqueId: mapping.scalevVariantUniqueId,
        ...history,
      },
      update: {
        qtyPerOrder: mapping.qtyPerOrder,
        ...(mapping.scalevVariantUniqueId ? { scalevVariantUniqueId: mapping.scalevVariantUniqueId } : {}),
        ...history,
      },
      include: { product: { select: { sku: true, name: true } } },
    });
  }

  for (const [itemName, scope] of grouped.scopes) {
    await prisma.scalevMapping.updateMany({
      where: { itemName },
      data: {
        applyToHistory: scope.applyToHistory,
        applyFrom: scope.applyFrom,
      },
    });
  }

  return { ok: true, last };
}

// GET: List all mappings (with optional pagination)
export async function GET(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const include = { product: { select: { sku: true, name: true } } };

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "100") || 100));
      const skip = (page - 1) * limit;

      const [mappings, total] = await Promise.all([
        prisma.scalevMapping.findMany({
          include,
          orderBy: { itemName: "asc" },
          skip,
          take: limit,
        }),
        prisma.scalevMapping.count(),
      ]);

      return NextResponse.json({ data: mappings, total, page, limit });
    }

    const mappings = await prisma.scalevMapping.findMany({
      include,
      orderBy: { itemName: "asc" },
    });
    return NextResponse.json(mappings);
  } catch (error) {
    console.error("Mapping GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

// POST: Create or bulk-create mappings (supports multiple products per item)
export async function handleScalevMappingPost(
  request: NextRequest,
  deps: { requireAuth: typeof requireRole } = { requireAuth: requireRole },
) {
  const auth = await deps.requireAuth(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const body = await request.json();

    // Bulk create: { mappings: [{ itemName, productId, qtyPerOrder?, scalevVariantUniqueId?, applyToHistory?, applyFrom? }] }
    if (Array.isArray(body.mappings)) {
      const prepared: PreparedMapping[] = [];
      for (const raw of body.mappings as MappingBody[]) {
        const qtyPerOrder = raw.qtyPerOrder ?? 1;
        const result = prepareMapping(
          raw,
          typeof qtyPerOrder === "number" ? qtyPerOrder : Number(qtyPerOrder) || 1,
        );
        if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
        if ("mapping" in result) prepared.push(result.mapping);
      }

      const written = await writeMappings(prepared);
      if (!written.ok) return NextResponse.json({ error: written.error }, { status: 400 });

      const flushKeys = new Map<string, { itemName: string; scalevVariantUniqueId: string | null }>();
      for (const mapping of prepared) {
        const flushKey = `${mapping.scalevVariantUniqueId ?? ""}|${mapping.itemName.toLowerCase().trim()}`;
        flushKeys.set(flushKey, {
          itemName: mapping.itemName,
          scalevVariantUniqueId: mapping.scalevVariantUniqueId,
        });
      }

      let flushed = 0;
      for (const key of flushKeys.values()) {
        flushed += await flushPendingScalevSalesForItem(key.itemName, key.scalevVariantUniqueId);
      }

      invalidateSidebarAlertsCache();
      return NextResponse.json({ created: prepared.length, total: body.mappings.length, flushed });
    }

    // Single create: { itemName, productId, qtyPerOrder, scalevVariantUniqueId?, applyToHistory?, applyFrom? }
    const single = prepareMapping(body as MappingBody, Number.parseInt(String(body.qtyPerOrder ?? ""), 10) || 1);
    if ("error" in single) return NextResponse.json({ error: single.error }, { status: 400 });
    if ("mapping" in single) {
      const written = await writeMappings([single.mapping]);
      if (!written.ok) return NextResponse.json({ error: written.error }, { status: 400 });
      const flushed = await flushPendingScalevSalesForItem(
        single.mapping.itemName,
        single.mapping.scalevVariantUniqueId,
      );
      const saved = written.last && typeof written.last === "object" ? written.last : {};
      invalidateSidebarAlertsCache();
      return NextResponse.json({ ...saved, flushed });
    }

    return NextResponse.json({ error: "itemName dan productId wajib" }, { status: 400 });
  } catch (error) {
    console.error("Mapping POST error:", error);
    return NextResponse.json(
      { error: "Gagal menyimpan mapping" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  return handleScalevMappingPost(request);
}

export async function PUT(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;
  const apiAuth = await requireApiAccess("/api/scalev-mapping", "PUT");
  if (apiAuth.response) return apiAuth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const itemName = typeof body?.itemName === "string" ? body.itemName : "";
    const rawMappings = Array.isArray(body?.mappings) ? body.mappings : [];
    const scalevVariantUniqueId = variantIdOf(body?.scalevVariantUniqueId);

    if (!itemName.trim() || rawMappings.length === 0) {
      return NextResponse.json({ error: "itemName dan minimal satu produk wajib" }, { status: 400 });
    }

    const scope = parseScalevHistoryScope(body as MappingBody);
    if (scope.kind === "error") {
      return NextResponse.json({ error: scope.error }, { status: 400 });
    }
    const history = scalevHistoryColumns(scope);

    const byProduct = new Map<string, { productId: string; qtyPerOrder: number }>();
    for (const raw of rawMappings) {
      if (!raw || typeof raw !== "object") continue;
      const productId = typeof raw.productId === "string" ? raw.productId.trim() : "";
      if (!productId) continue;
      const qty = Math.max(1, Number.parseInt(String(raw.qtyPerOrder ?? 1), 10) || 1);
      byProduct.set(productId, { productId, qtyPerOrder: qty });
    }
    const prepared = [...byProduct.values()];
    if (prepared.length === 0) {
      return NextResponse.json({ error: "Minimal satu produk valid wajib dipilih" }, { status: 400 });
    }

    const nextProductIds = prepared.map((p) => p.productId);
    await prisma.$transaction(async (tx) => {
      await tx.scalevMapping.deleteMany({
        where: { itemName, productId: { notIn: nextProductIds } },
      });
      for (const row of prepared) {
        await tx.scalevMapping.upsert({
          where: { itemName_productId: { itemName, productId: row.productId } },
          create: {
            itemName,
            productId: row.productId,
            qtyPerOrder: row.qtyPerOrder,
            scalevVariantUniqueId,
            ...history,
          },
          update: {
            qtyPerOrder: row.qtyPerOrder,
            ...(scalevVariantUniqueId ? { scalevVariantUniqueId } : {}),
            ...history,
          },
        });
      }
    });

    const flushed = await flushPendingScalevSalesForItem(itemName, scalevVariantUniqueId);
    invalidateSidebarAlertsCache();
    return NextResponse.json({ ok: true, count: prepared.length, flushed });
  } catch (error) {
    console.error("Mapping PUT error:", error);
    return NextResponse.json({ error: "Gagal memperbarui mapping" }, { status: 500 });
  }
}
