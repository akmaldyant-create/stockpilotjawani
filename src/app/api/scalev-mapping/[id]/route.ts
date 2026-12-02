import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/scalev-mapping/item", "DELETE");
    if (auth.response) return auth.response;
    const { id } = await params;
    await prisma.scalevMapping.delete({ where: { id } });
    invalidateSidebarAlertsCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Mapping DELETE error:", error);
    return NextResponse.json({ error: "Gagal menghapus" }, { status: 500 });
  }
}
