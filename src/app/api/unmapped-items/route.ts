import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

const VALID_SOURCES = new Set(["scalev", "mengantar", "gudang"]);

// Exclude UnmappedItem rows whose itemName is already covered by an existing mapping.
async function filterStale<T extends { itemName: string; source: string }>(items: T[]): Promise<T[]> {
  if (items.length === 0) return items;

  const needScalev = items.some((i) => i.source === "scalev" || i.source === "mengantar");
  const needGudang = items.some((i) => i.source === "gudang");

  const [scalevMappings, gudangMappings] = await Promise.all([
    needScalev
      ? prisma.scalevMapping.findMany({ select: { itemName: true, scalevVariantUniqueId: true } })
      : Promise.resolve([]),
    needGudang
      ? prisma.gudangMapping.findMany({ select: { gudangSku: true } })
      : Promise.resolve([]),
  ]);

  const scalevSet = new Set(scalevMappings.map((m) => m.itemName.toLowerCase().trim()));
  const scalevVariantSet = new Set(
    scalevMappings
      .map((m) => m.scalevVariantUniqueId?.trim())
      .filter((id): id is string => Boolean(id)),
  );
  const gudangSet = new Set(gudangMappings.map((m) => m.gudangSku.toLowerCase().trim()));

  return items.filter((i) => {
    const key = i.itemName.toLowerCase().trim();
    if (i.source === "scalev" || i.source === "mengantar") {
      const variantId = "scalevVariantUniqueId" in i
        ? (i as { scalevVariantUniqueId?: string | null }).scalevVariantUniqueId?.trim()
        : undefined;
      if (variantId && scalevVariantSet.has(variantId)) return false;
      return !scalevSet.has(key);
    }
    if (i.source === "gudang") return !gudangSet.has(key);
    return true;
  });
}

export async function GET(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;

  try {
    const apiAuth = await requireApiAccess("/api/unmapped-items", "GET");
    if (apiAuth.response) return apiAuth.response;
    const { searchParams } = new URL(request.url);
    const source = searchParams.get("source");
    const storeOn = searchParams.get("storeOn") === "true";
    const includeIgnored = searchParams.get("includeIgnored") === "true";
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const where: Record<string, unknown> = {};
    if (source) where.source = source;
    if (!includeIgnored) where.ignoredAt = null;
    if (storeOn) {
      where.store = { requireMapping: true };
    }

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "50") || 50));

      const allItems = await prisma.unmappedItem.findMany({
        where,
        orderBy: { lastSeen: "desc" },
      });
      const fresh = await filterStale(allItems);
      const total = fresh.length;
      const skip = (page - 1) * limit;
      const data = fresh.slice(skip, skip + limit);

      return NextResponse.json({ data, total, page, limit });
    }

    const items = await prisma.unmappedItem.findMany({
      where,
      orderBy: { lastSeen: "desc" },
    });
    const fresh = await filterStale(items);
    return NextResponse.json(fresh);
  } catch (error) {
    console.error("Unmapped items GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;

  try {
    const apiAuth = await requireApiAccess("/api/unmapped-items", "PATCH");
    if (apiAuth.response) return apiAuth.response;

    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    const source = body?.source;
    const rawNames: unknown[] = Array.isArray(body?.itemNames) ? body.itemNames : [];

    if (action !== "ignore" && action !== "restore") {
      return NextResponse.json({ error: "action harus 'ignore' atau 'restore'" }, { status: 400 });
    }
    if (typeof source !== "string" || !VALID_SOURCES.has(source)) {
      return NextResponse.json({ error: "source tidak valid" }, { status: 400 });
    }

    const cleanNames: string[] = [
      ...new Set(
        rawNames
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ];
    if (cleanNames.length === 0 || cleanNames.length > 200) {
      return NextResponse.json(
        { error: "itemNames harus berisi 1 sampai 200 item" },
        { status: 400 },
      );
    }

    const result = await prisma.unmappedItem.updateMany({
      where: { source, itemName: { in: cleanNames } },
      data: { ignoredAt: action === "ignore" ? new Date() : null },
    });

    invalidateSidebarAlertsCache();
    return NextResponse.json({ ok: true, count: result.count });
  } catch (error) {
    console.error("Unmapped items PATCH error:", error);
    return NextResponse.json({ error: "Gagal memperbarui status item" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;
  const apiAuth = await requireApiAccess("/api/unmapped-items", "DELETE");
  if (apiAuth.response) return apiAuth.response;

  const { searchParams } = new URL(request.url);
  const itemName = searchParams.get("itemName");
  const source = searchParams.get("source") ?? "scalev";

  if (!itemName) {
    return NextResponse.json({ error: "itemName required" }, { status: 400 });
  }

  try {
    await prisma.unmappedItem.delete({
      where: { itemName_source: { itemName, source } },
    });
  } catch {
    // Already deleted or doesn't exist
  }

  invalidateSidebarAlertsCache();
  return NextResponse.json({ ok: true });
}
