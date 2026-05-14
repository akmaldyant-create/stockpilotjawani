import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 15;

export async function GET() {
  try {
    const [stores, links, mappings] = await Promise.all([
      prisma.scalevStore.findMany({
        orderBy: [{ requireMapping: "desc" }, { name: "asc" }],
      }),
      prisma.scalevStoreVariant.findMany({
        include: { variant: { select: { variantName: true } } },
      }),
      prisma.scalevMapping.findMany({ select: { itemName: true } }),
    ]);

    const mappedNames = new Set(mappings.map((m) => m.itemName.toLowerCase().trim()));

    const counts = new Map<string, { mapped: number; unmapped: number; total: number }>();
    for (const store of stores) counts.set(store.id, { mapped: 0, unmapped: 0, total: 0 });
    for (const link of links) {
      const stat = counts.get(link.storeId);
      if (!stat) continue;
      stat.total++;
      if (mappedNames.has(link.variant.variantName.toLowerCase().trim())) stat.mapped++;
      else stat.unmapped++;
    }

    return NextResponse.json(
      stores.map((s) => ({
        id: s.id,
        scalevStoreId: s.scalevStoreId,
        businessId: s.businessId,
        name: s.name,
        customDomain: s.customDomain,
        logoUrl: s.logoUrl,
        requireMapping: s.requireMapping,
        lastSyncedAt: s.lastSyncedAt,
        counts: counts.get(s.id) ?? { mapped: 0, unmapped: 0, total: 0 },
      }))
    );
  } catch (error) {
    console.error("GET /api/scalev-stores error:", error);
    return NextResponse.json({ error: "Database error" }, { status: 503 });
  }
}
