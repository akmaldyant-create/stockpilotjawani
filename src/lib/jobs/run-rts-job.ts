import type { SyncOpts } from "@/lib/rts-sync";
import { doSync } from "@/lib/rts-sync";
import type { RtsRunStats } from "@/lib/rts-sync-apply";
import {
  markJobFailed,
  markJobSucceeded,
  prismaSyncJobStore,
  startJob,
  touchJob,
  updateProgress,
} from "@/lib/jobs/sync-job";
import type { SyncJobStore } from "@/lib/jobs/types";
import { sanitizeJobError, type SyncJobTrigger } from "@/lib/jobs/types";
import { createPlatformJobRunner } from "@/lib/cloudflare/job-runner";
import type { JobRunner } from "@/lib/jobs/runner";

async function pingHealthcheck(stats: RtsRunStats & { dryRun?: boolean }): Promise<void> {
  const url = process.env.HEALTHCHECK_RETURNS_URL;
  if (!url || stats.dryRun || !stats.fetchComplete) return;
  await fetch(url).catch(() => undefined);
}

export async function executeRtsJob(
  jobId: string,
  opts: SyncOpts,
  store: SyncJobStore = prismaSyncJobStore,
): Promise<void> {
  try {
    const stats = await doSync({
      ...opts,
      onHeartbeat: () => touchJob(jobId, store),
      onProgress: async (snapshot) => {
        await updateProgress(jobId, snapshot, store);
      },
    });
    await markJobSucceeded(jobId, stats, store);
    await pingHealthcheck(stats);
  } catch (error) {
    console.error("Mengantar RTS sync error:", sanitizeJobError(error));
    await markJobFailed(jobId, error, store);
  }
}

export async function enqueueRtsSync(args: {
  trigger: SyncJobTrigger;
  triggeredById: string | null;
  opts: SyncOpts;
  store?: SyncJobStore;
  runner?: JobRunner;
}): Promise<{ id: string }> {
  const store = args.store ?? prismaSyncJobStore;
  const { job, reused } = await startJob(
    {
      kind: "RTS_SYNC",
      trigger: args.trigger,
      triggeredById: args.triggeredById,
      progress: {
        backfill: !!args.opts.backfill,
        dryRun: !!args.opts.dryRun,
        ...(args.opts.freshHours != null ? { freshHours: args.opts.freshHours } : {}),
      },
    },
    store,
  );
  if (!reused) {
    const runner = args.runner ?? createPlatformJobRunner("RTS_SYNC");
    runner.start(() => executeRtsJob(job.id, args.opts, store), { jobId: job.id });
  }
  return { id: job.id };
}
