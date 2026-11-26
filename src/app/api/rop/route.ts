import { NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { calculateRop } from "@/lib/rop";
import { getHppMap } from "@/lib/hpp";

export const maxDuration = 10;
// Jangan memakai ISR/revalidate di route terproteksi: di Workers + OpenNext,
// error saat build/revalidasi tanpa cookie bisa tersimpan di R2 cache.
export const dynamic = "force-dynamic";

export async function GET() {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const features = effectiveFeatures(access.role, access.allowedFeatures);
  if (!canAccessPath(features, "/api/rop", "GET")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const [items, hppMap] = await Promise.all([calculateRop(), getHppMap()]);
    return NextResponse.json({ items, hppMap });
  } catch (error) {
    console.error("ROP API error:", error);
    return NextResponse.json(
      { error: "Database connection failed" },
      { status: 503 }
    );
  }
}
