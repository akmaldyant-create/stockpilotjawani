import { NextRequest } from "next/server";
import { handleScalevSyncGet, handleScalevSyncPost } from "@/lib/jobs/heavy-sync-http";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  return handleScalevSyncGet(request);
}

export async function POST(request: NextRequest) {
  return handleScalevSyncPost(request);
}
