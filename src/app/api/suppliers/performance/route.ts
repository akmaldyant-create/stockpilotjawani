import { NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { loadSupplierPerformance } from "@/lib/supplier-performance-load";

export async function GET() {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const rows = await loadSupplierPerformance();
    return NextResponse.json(rows);
  } catch (error) {
    console.error("suppliers/performance GET error:", error);
    return NextResponse.json({ error: "Gagal memuat performa supplier" }, { status: 500 });
  }
}
