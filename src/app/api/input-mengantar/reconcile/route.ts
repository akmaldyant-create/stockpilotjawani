import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { InputMengantarActionError } from "@/lib/input-mengantar-mutations";
import { reconcileUncertainOrder, type ReconcileUncertainAction } from "@/lib/input-mengantar-reconcile";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;

    const body = await request.json().catch(() => ({}));
    const scalevOrderId = String(body.scalevOrderId ?? "").trim();
    const action = String(body.action ?? "").trim();

    if (!scalevOrderId) {
      return NextResponse.json({ error: "scalevOrderId wajib" }, { status: 400 });
    }
    if (action !== "mark_sent" && action !== "release_failed") {
      return NextResponse.json({ error: "action harus mark_sent atau release_failed" }, { status: 400 });
    }

    const result = await reconcileUncertainOrder(
      prisma,
      scalevOrderId,
      action as ReconcileUncertainAction,
    );
    invalidateRopCache();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof InputMengantarActionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("reconcile error:", error);
    return NextResponse.json(
      { error: "Gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}
