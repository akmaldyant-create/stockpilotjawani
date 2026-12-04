import { NextRequest, NextResponse } from "next/server";
import { InputMengantarActionError } from "@/lib/input-mengantar-mutations";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import { sendInputMengantarOrders } from "@/lib/input-mengantar-send";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 300;

// Kirim order (bucket "ready") ke Mengantar per (gudang asal, kurir) = 1 batch.
// Mode dryRun (default kalau INPUT_MENGANTAR_SEND_ENABLED != "1") hanya validasi payload.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;

    const body = await request.json().catch(() => ({}));
    const ids: string[] = Array.isArray(body.scalevOrderIds) ? body.scalevOrderIds.map(String) : [];
    const sendEnabled = process.env.INPUT_MENGANTAR_SEND_ENABLED === "1";

    const result = await sendInputMengantarOrders({
      scalevOrderIds: ids,
      dryRunRequested: body.dryRun === true,
      sendEnabled,
    });
    if (body.dryRun !== true && sendEnabled) {
      invalidateRopCache();
    }
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof InputMengantarActionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Input Mengantar send error:", error);
    return NextResponse.json(
      { error: "Kirim gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}
