import { NextResponse } from "next/server";
import { getAccess } from "@/lib/access";

export async function POST() {
  const access = await getAccess();
  if (!access) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json(
    {
      error: "Penyesuaian stok manual dinonaktifkan. Gunakan Stock Opname untuk koreksi stok.",
    },
    { status: 410 },
  );
}
