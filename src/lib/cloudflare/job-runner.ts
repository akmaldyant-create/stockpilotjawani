import { getCloudflareContext } from "@opennextjs/cloudflare";
import { WORKFLOW_BINDING, type WorkerEnv } from "@/lib/cloudflare/types";
import type { JobRunner } from "@/lib/jobs/runner";
import type { SyncJobKind } from "@/lib/jobs/types";
import { createVercelJobRunner } from "@/lib/jobs/vercel-runner";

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
      if (!binding || typeof binding !== "object" || !("create" in binding)) {
        throw new Error(`Binding workflow ${WORKFLOW_BINDING[kind]} tidak ada`);
      }
      ctx.waitUntil(Promise.resolve(binding.create({ params: { jobId } })));
    },
  };
}

/** Di Node/Vercel tetap `after()`. Di Workers membuat instance Workflow. */
export function createPlatformJobRunner(kind: SyncJobKind): JobRunner {
  if (isCloudflareWorker()) return createCloudflareJobRunner(kind);
  return createVercelJobRunner();
}
