import { createAdapterDb } from "@/lib/cloudflare/db";
import { launchQueuedScalev } from "@/lib/cloudflare/scalev-follow-up";
import { runRtsChunk, type RtsChunkOutput } from "@/lib/cloudflare/rts-chunk";
import type { WorkerEnv } from "@/lib/cloudflare/types";
import { pullInputMengantar } from "@/lib/input-mengantar-pull";
import { INPUT_MENGANTAR_PULL_RETRIES } from "@/lib/jobs/retries";
import { markJobFailed, markJobSucceeded, readJob, updateProgress } from "@/lib/jobs/sync-job";
import { sanitizeJobError, type SyncJobKind } from "@/lib/jobs/types";
import { syncMengantarPickup } from "@/lib/mengantar-pickup-sync";
import { dbContext, prisma } from "@/lib/prisma";
import { syncScalevDay } from "@/lib/scalev-sync-run";
import { RTS_MAX_PAGES, RTS_PAGES_PER_CHUNK } from "@/lib/rts-sync";
import { deleteRtsScratch } from "@/lib/rts-sync-pass";

export interface WorkflowStepConfig {
  retries: { limit: number; delay: string; backoff: "constant" };
  timeout: string;
}

export interface WorkflowStepLike {
  do<T>(name: string, config: WorkflowStepConfig, callback: () => Promise<T>): Promise<T>;
}

/** Retries mengikuti S3: tarik Input Mengantar, Scalev, pickup, dan RTS semuanya 0. */
export function stepConfigFor(kind: SyncJobKind): WorkflowStepConfig {
  const limit = kind === "INPUT_MENGANTAR_PULL" ? INPUT_MENGANTAR_PULL_RETRIES : 0;
  return {
    retries: { limit, delay: "1 second", backoff: "constant" },
    timeout: "15 minutes",
  };
}

type OpenWorkflowDb = (connectionString: string) => { $disconnect(): Promise<void> };

async function withDb<T>(env: WorkerEnv, fn: () => Promise<T>, openDb?: OpenWorkflowDb): Promise<T> {
  const db = (openDb ?? ((url: string) => createAdapterDb(url, true)))(env.HYPERDRIVE.connectionString);
  try {
    return await dbContext.run(db as never, fn);
  } finally {
    await db.$disconnect();
  }
}

export async function runInputMengantarWorkflow(
  step: WorkflowStepLike,
  env: WorkerEnv,
  jobId: string,
): Promise<void> {
  await step.do("input-mengantar-pull", stepConfigFor("INPUT_MENGANTAR_PULL"), async () => {
    await withDb(env, async () => {
      try {
        const result = await pullInputMengantar({
          onProgress: async (snapshot) => {
            await updateProgress(jobId, snapshot);
          },
        });
        await markJobSucceeded(jobId, result);
      } catch (error) {
        console.error("Input Mengantar pull error:", sanitizeJobError(error));
        await markJobFailed(jobId, error);
        throw error;
      }
    });
  });
}

export async function runScalevWorkflow(
  step: WorkflowStepLike,
  env: WorkerEnv,
  jobId: string,
): Promise<void> {
  await step.do("scalev-sync", stepConfigFor("SCALEV_SYNC"), async () => {
    await withDb(env, async () => {
      try {
        const job = await readJob(jobId);
        const date = typeof job?.progress.wibDate === "string" ? job.progress.wibDate : null;
        const result = await syncScalevDay(date, {
          onProgress: async (snapshot) => {
            await updateProgress(jobId, snapshot);
          },
        });
        await markJobSucceeded(jobId, result);
      } catch (error) {
        console.error("Scalev sync error:", sanitizeJobError(error));
        await markJobFailed(jobId, error);
        throw error;
      } finally {
        try {
          await launchQueuedScalev(env);
        } catch (error) {
          console.error("Scalev antrian cron:", sanitizeJobError(error));
        }
      }
    });
  });
}

export async function runMengantarPickupWorkflow(
  step: WorkflowStepLike,
  env: WorkerEnv,
  jobId: string,
): Promise<void> {
  await step.do("mengantar-pickup-sync", stepConfigFor("MENGANTAR_PICKUP_SYNC"), async () => {
    await withDb(env, async () => {
      try {
        const result = await syncMengantarPickup({
          onProgress: async (snapshot) => {
            await updateProgress(jobId, snapshot);
          },
        });
        await markJobSucceeded(jobId, result);
      } catch (error) {
        console.error("Mengantar sync error:", sanitizeJobError(error));
        await markJobFailed(jobId, error);
        throw error;
      }
    });
  });
}

const RTS_MAX_CHUNKS = Math.ceil(RTS_MAX_PAGES / RTS_PAGES_PER_CHUNK);

type RtsChunkRunner = typeof runRtsChunk;

export async function runRtsWorkflow(
  step: WorkflowStepLike,
  env: WorkerEnv,
  jobId: string,
  runChunk: RtsChunkRunner = runRtsChunk,
  openDb?: OpenWorkflowDb,
): Promise<void> {
  const config = stepConfigFor("RTS_SYNC");
  let cursor: string | null = null;
  let done = false;
  for (let index = 1; index <= RTS_MAX_CHUNKS && !done; index += 1) {
    const output: RtsChunkOutput = await step.do(`rts-chunk-${index}`, config, async () => {
      return withDb(env, async () => {
        try {
          return await runChunk({ jobId, cursor });
        } catch (error) {
          console.error("Mengantar RTS sync error:", sanitizeJobError(error));
          await markJobFailed(jobId, error);
          await deleteRtsScratch(prisma, jobId).catch((cleanupError) => {
            console.error("[rts-sync] gagal hapus scratch:", sanitizeJobError(cleanupError));
          });
          throw error;
        }
      }, openDb);
    });
    cursor = output.cursor;
    done = output.done;
  }
  // Chunk 20 halaman yang kena batas 2000, atau step yang habis karena deadline
  // 240s, tetap di-finalize (stoppedBy maxpages/deadline). Jalur Vercel tidak
  // menandai job itu FAILED.
  if (!done) {
    await step.do("rts-chunk-final", config, async () => {
      return withDb(env, async () => {
        try {
          return await runChunk({ jobId, cursor, finish: true });
        } catch (error) {
          console.error("Mengantar RTS sync error:", sanitizeJobError(error));
          await markJobFailed(jobId, error);
          await deleteRtsScratch(prisma, jobId).catch((cleanupError) => {
            console.error("[rts-sync] gagal hapus scratch:", sanitizeJobError(cleanupError));
          });
          throw error;
        }
      }, openDb);
    });
  }
}
