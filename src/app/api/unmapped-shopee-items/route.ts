import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

export async function GET(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;

  try {
    const apiAuth = await requireApiAccess("/api/unmapped-shopee-items", "GET");
    if (apiAuth.response) return apiAuth.response;
    const { searchParams } = new URL(request.url);
    const includeIgnored = searchParams.get("includeIgnored") === "true";
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;
    const where = includeIgnored ? undefined : { ignoredAt: null };

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "50") || 50));
      const skip = (page - 1) * limit;

      const [items, total] = await Promise.all([
        prisma.unmappedShopeeItem.findMany({
          where,
          orderBy: { lastSeen: "desc" },
          skip,
          take: limit,
        }),
        prisma.unmappedShopeeItem.count({ where }),
      ]);

      return NextResponse.json({ data: items, total, page, limit });
    }

    const items = await prisma.unmappedShopeeItem.findMany({
      where,
      orderBy: { lastSeen: "desc" },
    });
    return NextResponse.json(items);
  } catch (error) {
    console.error("Unmapped shopee items GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function PATCH(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;

  try {
    const apiAuth = await requireApiAccess("/api/unmapped-shopee-items", "PATCH");
    if (apiAuth.response) return apiAuth.response;

    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    const rawItems = Array.isArray(body?.items) ? body.items : [];

    if (action !== "ignore" && action !== "restore") {
      return NextResponse.json({ error: "action harus 'ignore' atau 'restore'" }, { status: 400 });
    }

    const dedup = new Map<string, { skuInduk: string; namaVariasi: string }>();
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") continue;
      const skuInduk = typeof raw.skuInduk === "string" ? raw.skuInduk.trim() : "";
      const namaVariasi = typeof raw.namaVariasi === "string" ? raw.namaVariasi.trim() : "";
      if (!skuInduk) continue;
      dedup.set(`${skuInduk}|${namaVariasi}`, { skuInduk, namaVariasi });
    }
    const cleanItems = [...dedup.values()];
    if (cleanItems.length === 0 || cleanItems.length > 200) {
      return NextResponse.json(
        { error: "items harus berisi 1 sampai 200 item" },
        { status: 400 },
      );
    }

    const result = await prisma.unmappedShopeeItem.updateMany({
      where: {
        OR: cleanItems.map((i) => ({ skuInduk: i.skuInduk, namaVariasi: i.namaVariasi })),
      },
      data: { ignoredAt: action === "ignore" ? new Date() : null },
    });

    invalidateSidebarAlertsCache();
    return NextResponse.json({ ok: true, count: result.count });
  } catch (error) {
    console.error("Unmapped shopee items PATCH error:", error);
    return NextResponse.json({ error: "Gagal memperbarui status item Shopee" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const roleAuth = await requireRole(canManageMasterData);
  if (roleAuth.response) return roleAuth.response;
  const apiAuth = await requireApiAccess("/api/unmapped-shopee-items", "DELETE");
  if (apiAuth.response) return apiAuth.response;

  const { searchParams } = new URL(request.url);
  const skuInduk = searchParams.get("skuInduk");
  const namaVariasi = searchParams.get("namaVariasi") ?? "";

  if (!skuInduk) {
    return NextResponse.json({ error: "skuInduk required" }, { status: 400 });
  }

  try {
    await prisma.unmappedShopeeItem.delete({
      where: { skuInduk_namaVariasi: { skuInduk, namaVariasi } },
    });
  } catch { /* already deleted */ }

  invalidateSidebarAlertsCache();
  return NextResponse.json({ ok: true });
}
