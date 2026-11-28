import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 10;

export async function GET() {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/scalev-stores", "GET");
    if (auth.response) return auth.response;
    const stores = await prisma.scalevStore.findMany({
      orderBy: [{ requireMapping: "desc" }, { name: "asc" }],
      select: {
        id: true,
        scalevStoreId: true,
        businessId: true,
        name: true,
        customDomain: true,
        logoUrl: true,
        requireMapping: true,
      },
    });
    return NextResponse.json(stores);
  } catch (error) {
    console.error("GET /api/scalev-stores error:", error);
    return NextResponse.json({ error: "Database error" }, { status: 503 });
  }
}
