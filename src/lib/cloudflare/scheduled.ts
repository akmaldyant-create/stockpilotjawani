import { createAdapterDb } from "@/lib/cloudflare/db";
import { CRON_TO_KIND, WORKFLOW_BINDING, type WaitUntilCtx, type WorkerEnv } from "@/lib/cloudflare/types";
import { startJob as defaultStartJob } from "@/lib/jobs/sync-job";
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
  },
): Promise<void> {
  const kind = CRON_TO_KIND[event.cron as keyof typeof CRON_TO_KIND];
  if (!kind) return;

  const openDb = deps?.openDb ?? createAdapterDb;
  const begin = deps?.startJob ?? ((input: StartJobInput) => defaultStartJob(input));
  const db = openDb(env.HYPERDRIVE.connectionString);
  try {
    await dbContext.run(db as never, async () => {
      const progress = kind === "SCALEV_SYNC"
        ? { wibDate: resolveScalevSyncDate(null).wibDateStr }
        : {};
      const { job, reused } = await begin({ kind, trigger: "CRON", progress });
      if (reused) return;
      const binding = env[WORKFLOW_BINDING[kind]] as WorkerEnv["RtsSyncWorkflow"];
      await binding.create({ params: { jobId: job.id } });
    });
  } finally {
    ctx.waitUntil(db.$disconnect());
  }
}
