import { createAdapterDb } from "@/lib/cloudflare/db";
import { startCloudflareWorkflow } from "@/lib/cloudflare/start-workflow";
import {
  AUTO_RESTOCK_CRON,
  CRON_TO_KIND,
  WORKFLOW_BINDING,
  type WaitUntilCtx,
  type WorkerEnv,
} from "@/lib/cloudflare/types";
import { claimScalevCron } from "@/lib/jobs/scalev-queue";
import { markJobFailed, startJob as defaultStartJob } from "@/lib/jobs/sync-job";
import type { StartJobInput } from "@/lib/jobs/sync-job";
import type { SyncJobRecord } from "@/lib/jobs/types";
import { dbContext } from "@/lib/prisma";
import { resolveScalevSyncDate } from "@/lib/scalev-sync-date";

type DbClient = { $disconnect(): Promise<void> };

export async function handleWorkerScheduled(
  event: { cron: string },
  env: WorkerEnv,
  ctx: WaitUntilCtx,
  deps?: {
    openDb?: (connectionString: string) => DbClient;
    startJob?: (input: StartJobInput) => Promise<{ job: SyncJobRecord; reused: boolean }>;
    claimScalev?: (input: { wibDate: string }) => Promise<{ job: SyncJobRecord; start: boolean }>;
    markFailed?: (jobId: string, error: unknown) => Promise<unknown>;
    runAutoRestock?: (input: { env: WorkerEnv; ctx: WaitUntilCtx }) => Promise<unknown>;
  },
): Promise<void> {
  const openDb = deps?.openDb ?? ((url: string) => createAdapterDb(url, true));

  if (event.cron === AUTO_RESTOCK_CRON) {
    if (!deps?.runAutoRestock) {
      console.warn("Auto restock cron dipicu tanpa handler runAutoRestock");
      return;
    }
    const db = openDb(env.HYPERDRIVE.connectionString);
    try {
      await dbContext.run(db as never, () => deps.runAutoRestock!({ env, ctx }));
    } finally {
      ctx.waitUntil(db.$disconnect());
    }
    return;
  }

  const kind = CRON_TO_KIND[event.cron as keyof typeof CRON_TO_KIND];
  if (!kind) return;

  const begin = deps?.startJob ?? ((input: StartJobInput) => defaultStartJob(input));
  const claimScalev = deps?.claimScalev ?? claimScalevCron;
  const db = openDb(env.HYPERDRIVE.connectionString);
  try {
    await dbContext.run(db as never, async () => {
      const fail = deps?.markFailed ?? ((id: string, error: unknown) => markJobFailed(id, error));
      if (kind === "SCALEV_SYNC") {
        const wibDate = resolveScalevSyncDate(null).wibDateStr;
        const claimed = await claimScalev({ wibDate });
        if (!claimed.start) return;
        try {
          await startCloudflareWorkflow({ binding: env.ScalevSyncWorkflow, jobId: claimed.job.id, markFailed: fail });
        } catch {
          // Job sudah FAILED. Cron tidak boleh mengulang lewat HTTP.
        }
        return;
      }
      const { job, reused } = await begin({ kind, trigger: "CRON", progress: {} });
      if (reused) return;
      const binding = env[WORKFLOW_BINDING[kind]] as WorkerEnv["RtsSyncWorkflow"];
      try {
        await startCloudflareWorkflow({ binding, jobId: job.id, markFailed: fail });
      } catch {
        // Job sudah FAILED. Cron tidak boleh mengulang lewat HTTP.
      }
    });
  } finally {
    ctx.waitUntil(db.$disconnect());
  }
}
