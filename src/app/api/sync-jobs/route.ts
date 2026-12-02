import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { toSyncJobDto } from "@/lib/jobs/dto";
import { canViewSyncJobKind } from "@/lib/jobs/job-access";
import { readLatestJob } from "@/lib/jobs/sync-job";
import { isSyncJobKind } from "@/lib/jobs/types";

export async function GET(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const kind = request.nextUrl.searchParams.get("kind");
  if (!isSyncJobKind(kind)) {
    return NextResponse.json({ error: "Jenis job tidak dikenal" }, { status: 400 });
  }
  if (!canViewSyncJobKind(access, kind)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const job = await readLatestJob(kind);
  return NextResponse.json({ job: job ? toSyncJobDto(job, access) : null });
}
