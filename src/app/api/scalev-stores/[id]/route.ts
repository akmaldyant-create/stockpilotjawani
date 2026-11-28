import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 10;

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/scalev-stores/item", "PATCH");
    if (auth.response) return auth.response;
    const { id } = await params;
    const body = await request.json();

    const data: { requireMapping?: boolean } = {};
    if (typeof body.requireMapping === "boolean") data.requireMapping = body.requireMapping;

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
    }

    const updated = await prisma.scalevStore.update({ where: { id }, data });
    return NextResponse.json(updated);
  } catch (error) {
    console.error("PATCH /api/scalev-stores/[id] error:", error);
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
}
