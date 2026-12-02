import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { readJob } from "@/lib/jobs/sync-job";
import { toSyncJobDto } from "@/lib/jobs/dto";
import { canViewSyncJobKind } from "@/lib/jobs/job-access";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const job = await readJob(id);
  if (!job) return NextResponse.json({ error: "Job tidak ditemukan" }, { status: 404 });
  if (!canViewSyncJobKind(access, job.kind)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({ job: toSyncJobDto(job, access) });
}
