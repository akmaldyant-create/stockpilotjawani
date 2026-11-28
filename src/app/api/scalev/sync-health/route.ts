import { NextResponse } from "next/server";
import { loadMissingSalesDates } from "@/domains/rop/sales-health";
import { requireApiAccess } from "@/lib/access";

const CHECKED_DAYS = 14;

export async function GET() {
  const auth = await requireApiAccess("/api/scalev-stores", "GET");
  if (auth.response) return auth.response;

  const missingDates = await loadMissingSalesDates(CHECKED_DAYS);
  return NextResponse.json(
    { missingDates, checkedDays: CHECKED_DAYS },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
