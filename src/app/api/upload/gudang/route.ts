import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function POST() {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  const apiAuth = await requireApiAccess("/api/upload/gudang", "POST");
  if (apiAuth.response) return apiAuth.response;

  return NextResponse.json(
    {
      error:
        "Upload stok gudang dinonaktifkan. Stok masuk hanya melalui Terima PO dan koreksi fisik melalui Stock Opname.",
    },
    { status: 410 },
  );
}
