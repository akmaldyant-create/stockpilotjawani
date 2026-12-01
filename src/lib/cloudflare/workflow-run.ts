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

async function withConnection<T>(
  connectionString: string,
  fn: () => Promise<T>,
  openDb?: OpenWorkflowDb,
): Promise<T> {
  const db = (openDb ?? ((url: string) => createAdapterDb(url, true)))(connectionString);
  try {
    return await dbContext.run(db as never, fn);
  } finally {
    try {
      await db.$disconnect();
    } catch {
      // Klien sudah ditutup atau gagal saat cleanup.
    }
  }
}

async function withDb<T>(env: WorkerEnv, fn: () => Promise<T>, openDb?: OpenWorkflowDb): Promise<T> {
  const primaryUrl = env.HYPERDRIVE?.connectionString;
  if (!primaryUrl) {
    throw new Error("Binding HYPERDRIVE tidak memiliki connectionString");
  }
  return withConnection(primaryUrl, fn, openDb);
}

async function runAfterMark(afterMark?: () => Promise<void>): Promise<void> {
  if (!afterMark) return;
  try {
    await afterMark();
  } catch (cleanupError) {
    console.error("[workflow] gagal cleanup pasca-error:", sanitizeJobError(cleanupError));
  }
}

/**
 * Tandai SyncJob FAILED saat step Workflow gagal. Jika koneksi Hyperdrive gagal
 * (mis. kredensial belum sinkron), coba fallback ke `env.DATABASE_URL` atau
 * `process.env.DATABASE_URL` supaya job tidak tertinggal RUNNING 10 menit.
 */
export async function markWorkflowJobFailed(
  env: WorkerEnv,
  jobId: string,
  error: unknown,
  openDb?: OpenWorkflowDb,
  afterMark?: () => Promise<void>,
): Promise<void> {
  if (dbContext.getStore()) {
    try {
      await markJobFailed(jobId, error);
      await runAfterMark(afterMark);
      return;
    } catch (markError) {
      console.error("Gagal menandai SyncJob FAILED lewat Hyperdrive:", sanitizeJobError(markError));
    }
  }
  const primaryUrl = env.HYPERDRIVE?.connectionString;
  const fallbackUrl = (env.DATABASE_URL || process.env.DATABASE_URL || "").trim();
  if (!fallbackUrl || fallbackUrl === primaryUrl) return;
  try {
    await withConnection(
      fallbackUrl,
      async () => {
        await markJobFailed(jobId, error);
        await runAfterMark(afterMark);
      },
      openDb,
    );
  } catch (fallbackError) {
    console.error("Gagal menandai SyncJob FAILED lewat fallback DB:", sanitizeJobError(fallbackError));
  }
}

async function runWithWorkflowDb<T>(
  env: WorkerEnv,
  jobId: string,
  errorLabel: string,
  fn: () => Promise<T>,
  openDb?: OpenWorkflowDb,
  afterMark?: () => Promise<void>,
): Promise<T> {
  let handled = false;
  try {
    return await withDb(
      env,
      async () => {
        try {
          return await fn();
        } catch (error) {
          handled = true;
          console.error(`${errorLabel}:`, sanitizeJobError(error));
          await markWorkflowJobFailed(env, jobId, error, openDb, afterMark);
          throw error;
        }
      },
      openDb,
    );
  } catch (error) {
    if (!handled) {
      console.error(`${errorLabel}:`, sanitizeJobError(error));
      await markWorkflowJobFailed(env, jobId, error, openDb, afterMark);
    }
    throw error;
  }
}

export async function runInputMengantarWorkflow(
  step: WorkflowStepLike,
  env: WorkerEnv,
  jobId: string,
  openDb?: OpenWorkflowDb,
): Promise<void> {
  await step.do("input-mengantar-pull", stepConfigFor("INPUT_MENGANTAR_PULL"), async () => {
    await runWithWorkflowDb(
      env,
      jobId,
      "Input Mengantar pull error",
      async () => {
        const result = await pullInputMengantar({
          onProgress: async (snapshot) => {
            await updateProgress(jobId, snapshot);
          },
        });
        await markJobSucceeded(jobId, result);
      },
      openDb,
    );
  });
}

export async function runScalevWorkflow(
  step: WorkflowStepLike,
  env: WorkerEnv,
  jobId: string,
  openDb?: OpenWorkflowDb,
): Promise<void> {
  await step.do("scalev-sync", stepConfigFor("SCALEV_SYNC"), async () => {
    await runWithWorkflowDb(
      env,
      jobId,
      "Scalev sync error",
      async () => {
        try {
          const job = await readJob(jobId);
          const date = typeof job?.progress.wibDate === "string" ? job.progress.wibDate : null;
          const result = await syncScalevDay(date, {
            onProgress: async (snapshot) => {
              await updateProgress(jobId, snapshot);
            },
          });
          await markJobSucceeded(jobId, result);
        } finally {
          try {
            await launchQueuedScalev(env);
          } catch (error) {
            console.error("Scalev antrian cron:", sanitizeJobError(error));
          }
        }
      },
      openDb,
    );
  });
}

export async function runMengantarPickupWorkflow(
  step: WorkflowStepLike,
  env: WorkerEnv,
  jobId: string,
  openDb?: OpenWorkflowDb,
): Promise<void> {
  await step.do("mengantar-pickup-sync", stepConfigFor("MENGANTAR_PICKUP_SYNC"), async () => {
    await runWithWorkflowDb(
      env,
      jobId,
      "Mengantar sync error",
      async () => {
        const result = await syncMengantarPickup({
          onProgress: async (snapshot) => {
            await updateProgress(jobId, snapshot);
          },
        });
        await markJobSucceeded(jobId, result);
      },
      openDb,
    );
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
  const cleanupScratch = () => deleteRtsScratch(prisma, jobId);
  for (let index = 1; index <= RTS_MAX_CHUNKS && !done; index += 1) {
    const output: RtsChunkOutput = await step.do(`rts-chunk-${index}`, config, async () => {
      return runWithWorkflowDb(
        env,
        jobId,
        "Mengantar RTS sync error",
        () => runChunk({ jobId, cursor }),
        openDb,
        cleanupScratch,
      );
    });
    cursor = output.cursor;
    done = output.done;
  }
  // Chunk 20 halaman yang kena batas 2000, atau step yang habis karena deadline
  // 240s, tetap di-finalize (stoppedBy maxpages/deadline). Jalur Vercel tidak
  // menandai job itu FAILED.
  if (!done) {
    await step.do("rts-chunk-final", config, async () => {
      return runWithWorkflowDb(
        env,
        jobId,
        "Mengantar RTS sync error",
        () => runChunk({ jobId, cursor, finish: true }),
        openDb,
        cleanupScratch,
      );
    });
  }
}
