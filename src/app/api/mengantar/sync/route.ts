import { NextRequest } from "next/server";
import { handleMengantarSyncGet, handleMengantarSyncPost } from "@/lib/jobs/heavy-sync-http";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return handleMengantarSyncGet(request);
}

export async function POST() {
  return handleMengantarSyncPost();
}
