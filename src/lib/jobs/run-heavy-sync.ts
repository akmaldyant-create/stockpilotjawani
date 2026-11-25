import { pullInputMengantar, type PullPorts, type PullResult } from "@/lib/input-mengantar-pull";
import { syncMengantarPickup, type MengantarPickupPorts, type MengantarPickupStats } from "@/lib/mengantar-pickup-sync";
import { syncScalevDay, type ScalevSyncPorts, type SyncStats } from "@/lib/scalev-sync-run";
import type { JobRunner } from "@/lib/jobs/runner";
import {
  markJobFailed,
  markJobSucceeded,
  prismaSyncJobStore,
  startJob,
  updateProgress,
} from "@/lib/jobs/sync-job";
import { sanitizeJobError, type SyncJobStore, type SyncJobTrigger } from "@/lib/jobs/types";
import { createVercelJobRunner } from "@/lib/jobs/vercel-runner";

/** Tarik Input Mengantar membuka dan menutup run. Jangan diulang otomatis. */
export const INPUT_MENGANTAR_PULL_RETRIES = 0;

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
      const runner = args.runner ?? createVercelJobRunner();
      runner.start(async () => {
        const result = await args.work(job.id, store);
        await markJobSucceeded(job.id, result, store);
      }, {
        retries: args.retries,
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

export async function enqueueScalevSync(args: EnqueueBase & { dateParam: string | null; ports?: ScalevSyncPorts }): Promise<{ id: string }> {
  return schedule({
    ...args,
    kind: "SCALEV_SYNC",
    retries: 0,
    label: "Scalev sync error",
    work: async (jobId, store) => {
      const result: SyncStats = await syncScalevDay(args.dateParam, {
        ...args.ports,
        onProgress: async (snapshot) => {
          await updateProgress(jobId, snapshot, store);
        },
      });
      return result;
    },
  });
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
