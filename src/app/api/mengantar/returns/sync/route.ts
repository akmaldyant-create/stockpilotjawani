import { NextRequest } from "next/server";
import { canScanPacking } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { enqueueRtsSync } from "@/lib/jobs/run-rts-job";
import { handleRtsSyncGet, handleRtsSyncPost, type RtsSyncHttpDeps } from "@/lib/jobs/rts-sync-http";

export const maxDuration = 300;

const deps: RtsSyncHttpDeps = {
  requireUserId: async () => {
    const auth = await requireRole(canScanPacking);
    if (auth.response) return { response: auth.response };
    return { userId: auth.access.userId };
  },
  enqueueRtsSync,
};

export async function POST(request: NextRequest) {
  return handleRtsSyncPost(request, deps);
}

export async function GET(request: NextRequest) {
  return handleRtsSyncGet(request, deps);
}
