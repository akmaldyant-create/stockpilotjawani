import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { listStores } from "@/lib/scalev-client";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 60;

export async function POST() {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/scalev-stores/sync", "POST");
    if (auth.response) return auth.response;
    const stores = await listStores();

    let added = 0;
    let updated = 0;

    for (const s of stores) {
      const existing = await prisma.scalevStore.findUnique({
        where: { scalevStoreId: s.id },
      });
      const data = {
        businessId: s.business_id,
        name: s.name,
        customDomain: s.custom_domain?.full_url ?? null,
        logoUrl: s.logo ?? null,
      };
      if (existing) {
        await prisma.scalevStore.update({
          where: { scalevStoreId: s.id },
          data,
        });
        updated++;
      } else {
        await prisma.scalevStore.create({
          data: { scalevStoreId: s.id, ...data },
        });
        added++;
      }
    }

    return NextResponse.json({ added, updated, total: stores.length });
  } catch (error) {
    console.error("POST /api/scalev-stores/sync error:", error);
    const msg = error instanceof Error ? error.message : "Sync failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
