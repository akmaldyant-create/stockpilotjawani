import { startCloudflareWorkflow } from "@/lib/cloudflare/start-workflow";
import type { WorkerEnv } from "@/lib/cloudflare/types";
import { promoteQueuedScalev } from "@/lib/jobs/scalev-queue";
import { markJobFailed, prismaSyncJobStore } from "@/lib/jobs/sync-job";
import { sanitizeJobError, type SyncJobStore } from "@/lib/jobs/types";

/** Jalankan job Scalev yang mengantri setelah job tanggal lain selesai. */
export async function launchQueuedScalev(
  env: WorkerEnv,
  store: SyncJobStore = prismaSyncJobStore,
): Promise<void> {
  const next = await promoteQueuedScalev(store);
  if (!next) return;
  try {
    await startCloudflareWorkflow({
      binding: env.ScalevSyncWorkflow,
      jobId: next.id,
      markFailed: (id, error) => markJobFailed(id, error, store),
    });
  } catch (error) {
    console.error("Scalev antrian cron:", sanitizeJobError(error));
  }
}
