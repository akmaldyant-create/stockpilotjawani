import { pullInputMengantar, type PullPorts, type PullResult } from "@/lib/input-mengantar-pull";
import { syncMengantarPickup, type MengantarPickupPorts, type MengantarPickupStats } from "@/lib/mengantar-pickup-sync";
import { syncScalevDay, type ScalevSyncPorts, type SyncStats } from "@/lib/scalev-sync-run";
import { resolveScalevSyncDate } from "@/lib/scalev-sync-date";
import type { JobRunner } from "@/lib/jobs/runner";
import {
  markJobFailed,
  markJobSucceeded,
  prismaSyncJobStore,
  startJob,
  updateProgress,
} from "@/lib/jobs/sync-job";
import { sanitizeJobError, type SyncJobRecord, type SyncJobStore, type SyncJobTrigger } from "@/lib/jobs/types";
import { createPlatformJobRunner } from "@/lib/cloudflare/job-runner";
import { INPUT_MENGANTAR_PULL_RETRIES } from "@/lib/jobs/retries";
import { claimScalevCron, promoteQueuedScalev } from "@/lib/jobs/scalev-queue";

export { INPUT_MENGANTAR_PULL_RETRIES };

/** Sync tanggal lain tidak boleh menumpang job yang sedang berjalan. */
export class ScalevSyncBusyError extends Error {
  constructor() {
    super("Sync Scalev untuk tanggal lain masih berjalan. Tunggu selesai, lalu coba lagi.");
    this.name = "ScalevSyncBusyError";
  }
}

type EnqueueBase = {
  trigger: SyncJobTrigger;
  triggeredById: string | null;
  store?: SyncJobStore;
  runner?: JobRunner;
};

function schedule(args: EnqueueBase & {
  kind: "INPUT_MENGANTAR_PULL" | "SCALEV_SYNC" | "MENGANTAR_PICKUP_SYNC";
  retries: number;
  label: string;
  work: (jobId: string, store: SyncJobStore) => Promise<Record<string, unknown>>;
}): Promise<{ id: string }> {
  const store = args.store ?? prismaSyncJobStore;
  return startJob(
    { kind: args.kind, trigger: args.trigger, triggeredById: args.triggeredById },
    store,
  ).then(({ job, reused }) => {
    if (!reused) {
      const runner = args.runner ?? createPlatformJobRunner(args.kind);
      runner.start(async () => {
        const result = await args.work(job.id, store);
        await markJobSucceeded(job.id, result, store);
      }, {
        retries: args.retries,
        jobId: job.id,
        onFailure: async (error) => {
          console.error(`${args.label}:`, sanitizeJobError(error));
          await markJobFailed(job.id, error, store);
        },
      });
    }
    return { id: job.id };
  });
}

export async function enqueueInputMengantarPull(args: EnqueueBase & { ports?: PullPorts }): Promise<{ id: string }> {
  return schedule({
    ...args,
    kind: "INPUT_MENGANTAR_PULL",
    retries: INPUT_MENGANTAR_PULL_RETRIES,
    label: "Input Mengantar pull error",
    work: async (jobId, store) => {
      const result: PullResult = await pullInputMengantar({
        ...args.ports,
        onProgress: async (snapshot) => {
          await updateProgress(jobId, snapshot, store);
        },
      });
      return result;
    },
  });
}

function startScalevWork(args: EnqueueBase & {
  job: SyncJobRecord;
  ports?: ScalevSyncPorts;
}): void {
  const store = args.store ?? prismaSyncJobStore;
  const runner = args.runner ?? createPlatformJobRunner("SCALEV_SYNC");
  const dateParam = typeof args.job.progress.wibDate === "string" ? args.job.progress.wibDate : null;
  runner.start(async () => {
    try {
      const result: SyncStats = await syncScalevDay(dateParam, {
        ...args.ports,
        onProgress: async (snapshot) => {
          await updateProgress(args.job.id, snapshot, store);
        },
      });
      await markJobSucceeded(args.job.id, result, store);
    } catch (error) {
      console.error("Scalev sync error:", sanitizeJobError(error));
      await markJobFailed(args.job.id, error, store);
    }
    const next = await promoteQueuedScalev(store);
    if (next) startScalevWork({ ...args, job: next, store, runner });
  }, { retries: 0, jobId: args.job.id });
}

export async function enqueueScalevSync(args: EnqueueBase & { dateParam: string | null; ports?: ScalevSyncPorts }): Promise<{ id: string }> {
  const { wibDateStr } = resolveScalevSyncDate(args.dateParam);
  const store = args.store ?? prismaSyncJobStore;
  if (args.trigger === "CRON") {
    const claimed = await claimScalevCron({ wibDate: wibDateStr, triggeredById: args.triggeredById }, store);
    if (claimed.start) startScalevWork({ ...args, job: claimed.job, store });
    return { id: claimed.job.id };
  }
  const { job, reused } = await startJob({
    kind: "SCALEV_SYNC",
    trigger: args.trigger,
    triggeredById: args.triggeredById,
    progress: { wibDate: wibDateStr },
  }, store);
  if (reused) {
    if (job.progress.wibDate !== wibDateStr) throw new ScalevSyncBusyError();
    return { id: job.id };
  }
  startScalevWork({ ...args, job, store });
  return { id: job.id };
}

export async function enqueueMengantarPickupSync(args: EnqueueBase & { ports?: MengantarPickupPorts }): Promise<{ id: string }> {
  return schedule({
    ...args,
    kind: "MENGANTAR_PICKUP_SYNC",
    retries: 0,
    label: "Mengantar sync error",
    work: async (jobId, store) => {
      const result: MengantarPickupStats = await syncMengantarPickup({
        ...args.ports,
        onProgress: async (snapshot) => {
          await updateProgress(jobId, snapshot, store);
        },
      });
      return result;
    },
  });
}
