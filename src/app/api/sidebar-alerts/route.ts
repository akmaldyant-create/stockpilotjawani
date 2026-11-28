import { NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { loadSidebarAlertCounts } from "@/lib/sidebar-alerts";

// Response bergantung session/role, sehingga tidak boleh dicache lintas pengguna.
export const dynamic = "force-dynamic";

const EMPTY_ALERTS = { pembelian: 0, stokMinus: 0, mapping: 0, pendingApprovals: 0, siapDiorder: 0 };

export async function GET() {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (
      access.role === "STOCK_VIEWER" ||
      access.role === "PACKER" ||
      access.role === "INPUT_STAFF"
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    return NextResponse.json(await loadSidebarAlertCounts(prisma));
  } catch (error) {
    console.error("Sidebar alerts error:", error);
    return NextResponse.json(EMPTY_ALERTS, { status: 500 });
  }
}
