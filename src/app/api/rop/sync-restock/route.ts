import { NextResponse } from "next/server";
import { runAutoRestockSync } from "@/domains/rop/auto-restock-sync";
import { getAccess } from "@/lib/access";
import { canManageReorder, canViewCost } from "@/lib/roles";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const access = await getAccess();
    if (!access) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    if (!canManageReorder(access)) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const state = await runAutoRestockSync({ trigger: "MANUAL" });
    const sanitized = {
      ...state,
      totalSpendToday: canViewCost(access) ? state.totalSpendToday : null,
    };

    return NextResponse.json(sanitized, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Auto restock sync API error:", error);
    return NextResponse.json(
      { error: "Gagal memperbarui status restock dari Gacor" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
