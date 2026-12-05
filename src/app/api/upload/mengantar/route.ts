import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function POST() {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  const apiAuth = await requireApiAccess("/api/upload/mengantar", "POST");
  if (apiAuth.response) return apiAuth.response;

  return NextResponse.json(
    {
      error:
        "Upload manual Mengantar dinonaktifkan karena antrian Mengantar sudah tersinkronisasi otomatis ke Scan Packing.",
    },
    { status: 410 },
  );
}
