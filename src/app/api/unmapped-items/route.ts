import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

// Exclude UnmappedItem rows whose itemName is already covered by an existing mapping.
// Without this, stale rows (from uploads done before the mapping was created) keep
// inflating dashboard "belum termapping" counts even though /mapping page shows nothing.
// scalev + mengantar share ScalevMapping.itemName; gudang uses GudangMapping.gudangSku.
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
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/unmapped-items", "GET");
    if (auth.response) return auth.response;
    const { searchParams } = new URL(request.url);
    const source = searchParams.get("source"); // "scalev" | "mengantar" | "gudang" | null (all)
    const storeOn = searchParams.get("storeOn") === "true"; // filter ke toko Scalev yg requireMapping=true
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const where: Record<string, unknown> = {};
    if (source) where.source = source;
    if (storeOn) {
      // Cuma row yang punya storeId AND store.requireMapping=true.
      // Item legacy tanpa storeId tersembunyi sampai cron re-fetch (yang akan tag storeId).
      where.store = { requireMapping: true };
    }

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "50") || 50));

      // Fetch all matching rows then filter stale, then paginate in-memory.
      // UnmappedItem volume is small (manual upload artifacts), so this is fine.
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

export async function DELETE(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;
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

  return NextResponse.json({ ok: true });
}
