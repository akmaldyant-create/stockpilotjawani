import { NextResponse } from "next/server";
import { calculateRop } from "@/lib/rop";

export const maxDuration = 10;
// ROP recompute heavy (full catalog + 30d sales). Cache 60 detik server-side.
export const revalidate = 60;

export async function GET() {
  try {
    const results = await calculateRop();
    return NextResponse.json(results);
  } catch (error) {
    console.error("ROP API error:", error);
    return NextResponse.json(
      { error: "Database connection failed" },
      { status: 503 }
    );
  }
}
