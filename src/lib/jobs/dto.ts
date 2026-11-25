import type { SyncJobRecord } from "@/lib/jobs/types";

export function toSyncJobDto(job: SyncJobRecord) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    trigger: job.trigger,
    progress: job.progress,
    result: job.result,
    error: job.error,
    startedAt: job.startedAt.toISOString(),
    finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
    heartbeatAt: job.heartbeatAt.toISOString(),
  };
}
