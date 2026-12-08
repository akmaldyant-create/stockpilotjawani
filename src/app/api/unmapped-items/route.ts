import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { getCachedUnmappedCount, invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

const VALID_SOURCES = new Set(["scalev", "mengantar", "gudang"]);

type UnmappedItemRow = {
  id: string;
  itemName: string;
  source: string;
  storeId: string | null;
  scalevVariantUniqueId: string | null;
  lastSeen: Date;
  orderCount: number;
  ignoredAt: Date | null;
};

/**
 * Bangun klausa WHERE SQL untuk UnmappedItem yang belum tercakup di ScalevMapping/GudangMapping.
 * Memfilter langsung di Postgres agar tidak menarik ribuan baris mapping ke Workers.
 */
function buildFreshUnmappedWhere(opts: {
  source: string | null;
  includeIgnored: boolean;
  storeOn: boolean;
}): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`(
      (u."source" IN ('scalev', 'mengantar')
        AND NOT EXISTS (
          SELECT 1 FROM "ScalevMapping" sm
          WHERE lower(btrim(sm."itemName")) = lower(btrim(u."itemName"))
        )
        AND (
          u."scalevVariantUniqueId" IS NULL
          OR btrim(u."scalevVariantUniqueId") = ''
          OR NOT EXISTS (
            SELECT 1 FROM "ScalevMapping" sm
            WHERE sm."scalevVariantUniqueId" IS NOT NULL
              AND btrim(sm."scalevVariantUniqueId") <> ''
              AND btrim(sm."scalevVariantUniqueId") = btrim(u."scalevVariantUniqueId")
          )
        ))
      OR (u."source" = 'gudang' AND NOT EXISTS (
        SELECT 1 FROM "GudangMapping" gm
        WHERE lower(btrim(gm."gudangSku")) = lower(btrim(u."itemName"))
      ))
      OR (u."source" NOT IN ('scalev', 'mengantar', 'gudang'))
    )`,
  ];

  if (opts.source) {
    conditions.push(Prisma.sql`u."source" = ${opts.source}`);
  }
  if (!opts.includeIgnored) {
    conditions.push(Prisma.sql`u."ignoredAt" IS NULL`);
  }
  if (opts.storeOn) {
    conditions.push(
      Prisma.sql`EXISTS (
        SELECT 1 FROM "ScalevStore" s
        WHERE s."id" = u."storeId" AND s."requireMapping" = true
      )`,
    );
  }

  return Prisma.join(conditions, " AND ");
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
    const countOnly = searchParams.get("countOnly") === "true";
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    const whereSql = buildFreshUnmappedWhere({ source, includeIgnored, storeOn });

    if (countOnly) {
      const cacheKey = `${source ?? "all"}:${storeOn ? 1 : 0}:${includeIgnored ? 1 : 0}`;
      const count = await getCachedUnmappedCount(cacheKey, async () => {
        const rows = await prisma.$queryRaw<Array<{ count: number }>>`
          SELECT COUNT(*)::int AS "count"
          FROM "UnmappedItem" u
          WHERE ${whereSql}
        `;
        return Number(rows[0]?.count ?? 0);
      });
      return NextResponse.json({ count });
    }

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(500, parseInt(limitParam ?? "50") || 50));
      const skip = (page - 1) * limit;

      const [data, countRows] = await Promise.all([
        prisma.$queryRaw<UnmappedItemRow[]>`
          SELECT
            u."id",
            u."itemName",
            u."source",
            u."storeId",
            u."scalevVariantUniqueId",
            u."lastSeen",
            u."orderCount"::int AS "orderCount",
            u."ignoredAt"
          FROM "UnmappedItem" u
          WHERE ${whereSql}
          ORDER BY u."lastSeen" DESC
          LIMIT ${limit} OFFSET ${skip}
        `,
        prisma.$queryRaw<Array<{ count: number }>>`
          SELECT COUNT(*)::int AS "count"
          FROM "UnmappedItem" u
          WHERE ${whereSql}
        `,
      ]);

      return NextResponse.json({
        data,
        total: Number(countRows[0]?.count ?? 0),
        page,
        limit,
      });
    }

    const items = await prisma.$queryRaw<UnmappedItemRow[]>`
      SELECT
        u."id",
        u."itemName",
        u."source",
        u."storeId",
        u."scalevVariantUniqueId",
        u."lastSeen",
        u."orderCount"::int AS "orderCount",
        u."ignoredAt"
      FROM "UnmappedItem" u
      WHERE ${whereSql}
      ORDER BY u."lastSeen" DESC
    `;
    return NextResponse.json(items);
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
