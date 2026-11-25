import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createAdapterDb } from "@/lib/cloudflare/db";
import { startCloudflareWorkflow } from "@/lib/cloudflare/start-workflow";
import { WORKFLOW_BINDING, type WorkerEnv } from "@/lib/cloudflare/types";
import type { JobRunner } from "@/lib/jobs/runner";
import { markJobFailed } from "@/lib/jobs/sync-job";
import type { SyncJobKind } from "@/lib/jobs/types";
import { dbContext } from "@/lib/prisma";
import { createVercelJobRunner } from "@/lib/jobs/vercel-runner";

async function markFailedOnHyperdrive(env: WorkerEnv, jobId: string, error: unknown): Promise<void> {
  const db = createAdapterDb(env.HYPERDRIVE.connectionString, true);
  try {
    await dbContext.run(db, () => markJobFailed(jobId, error));
  } finally {
    await db.$disconnect();
  }
}

export function isCloudflareWorker(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

/** Jadwalkan Workflow. Kerja sendiri jalan di dalam step, bukan di sini. */
export function createCloudflareJobRunner(kind: SyncJobKind): JobRunner {
  return {
    start(_work, options) {
      const jobId = options?.jobId;
      if (!jobId) throw new Error("Cloudflare JobRunner butuh jobId");
      const { env, ctx } = getCloudflareContext();
      const binding = (env as WorkerEnv)[WORKFLOW_BINDING[kind]];
      const fail = (id: string, error: unknown) => markFailedOnHyperdrive(env as WorkerEnv, id, error);
      if (!binding || typeof binding !== "object" || !("create" in binding)) {
        ctx.waitUntil(fail(jobId, new Error(`Binding workflow ${WORKFLOW_BINDING[kind]} tidak ada`)));
        throw new Error(`Binding workflow ${WORKFLOW_BINDING[kind]} tidak ada`);
      }
      ctx.waitUntil(startCloudflareWorkflow({
        binding,
        jobId,
        markFailed: fail,
      }).catch(() => undefined));
    },
  };
}

/** Di Node/Vercel tetap `after()`. Di Workers membuat instance Workflow. */
export function createPlatformJobRunner(kind: SyncJobKind): JobRunner {
  if (isCloudflareWorker()) return createCloudflareJobRunner(kind);
  return createVercelJobRunner();
}
