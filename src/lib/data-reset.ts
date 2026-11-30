import { NextRequest, NextResponse } from "next/server";
import type { AccessSession } from "@/lib/access";
import { canResetData } from "@/lib/roles";

export const DATA_RESET_CONFIRMATION = "HAPUS";

function json(body: unknown, status: number) {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Hapus data sales atau mutasi. OWNER wajib, dan body harus berisi confirm: "HAPUS".
 * Pengecekan ada di handler, bukan hanya di proxy.
 */
export async function handleDataReset(
  request: NextRequest,
  deps: {
    getAccess: () => Promise<AccessSession | null>;
    deleteSales: () => Promise<number>;
    resetMutations: () => Promise<number>;
  },
): Promise<NextResponse> {
  try {
    const access = await deps.getAccess();
    if (!access) return json({ error: "Unauthorized" }, 401);
    if (!canResetData(access)) return json({ error: "Forbidden" }, 403);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Body tidak valid" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "Body tidak valid" }, 400);
    }

    const { type, confirm } = body as { type?: unknown; confirm?: unknown };
    if (confirm !== DATA_RESET_CONFIRMATION) {
      return json({ error: "Ketik HAPUS untuk konfirmasi" }, 400);
    }

    if (type === "sales") {
      const count = await deps.deleteSales();
      return json({ ok: true, message: `${count} data sales dihapus`, count }, 200);
    }

    if (type === "mutations") {
      const count = await deps.resetMutations();
      return json({
        ok: true,
        message: `${count} mutasi dihapus, inventory dikembalikan`,
        count,
      }, 200);
    }

    return json({ error: "Type harus 'sales' atau 'mutations'" }, 400);
  } catch (error) {
    console.error("Reset error:", error);
    return json({ error: "Reset gagal" }, 500);
  }
}
