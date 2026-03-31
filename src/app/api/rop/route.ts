import { NextResponse } from "next/server";
import { calculateRop } from "@/lib/rop";

export async function GET() {
  const results = await calculateRop();
  return NextResponse.json(results);
}
