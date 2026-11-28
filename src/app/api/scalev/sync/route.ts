import { NextRequest } from "next/server";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { handleScalevSyncGet, handleScalevSyncPost } from "@/lib/jobs/heavy-sync-http";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  return handleScalevSyncGet(request);
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  return handleScalevSyncPost(request);
}
