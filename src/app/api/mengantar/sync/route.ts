import { NextRequest } from "next/server";
import { canScanPacking } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { handleMengantarSyncGet, handleMengantarSyncPost } from "@/lib/jobs/heavy-sync-http";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return handleMengantarSyncGet(request);
}

export async function POST() {
  const auth = await requireRole(canScanPacking);
  if (auth.response) return auth.response;

  return handleMengantarSyncPost();
}
