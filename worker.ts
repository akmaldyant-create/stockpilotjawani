import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { runAutoRestockSync } from "@/domains/rop/auto-restock-sync";
import { handleWorkerFetch } from "@/lib/cloudflare/fetch-handler";
import { handleWorkerScheduled } from "@/lib/cloudflare/scheduled";
import type { WaitUntilCtx, WorkerEnv } from "@/lib/cloudflare/types";
import {
  runInputMengantarWorkflow,
  runMengantarPickupWorkflow,
  runRtsWorkflow,
  runScalevWorkflow,
} from "@/lib/cloudflare/workflow-run";

// Berkas ini baru ada setelah `opennextjs-cloudflare build`. CI belum punya hasil build itu.
// ts-expect-error tidak dipakai: baris ini hanya error saat berkas generated belum ada.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore generated worker, boleh belum ada saat typecheck
import generated, { DOQueueHandler, DOShardedTagCache } from "./.open-next/worker.js";

export { DOQueueHandler, DOShardedTagCache };

// Namespace tag cache baru, hanya di-bind `env.preview`. Class ikut ter-bundle
// di production karena entry worker satu, tetapi tidak ada binding atau migrasi
// top-level/production yang memakainya. Objek lama preview tidak dihapus.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore class dasar baru ada setelah `opennextjs-cloudflare build`
export class DOShardedTagCacheApac extends DOShardedTagCache {}

type JobParams = { jobId: string };

const worker = {
  fetch(request: Request, env: WorkerEnv, ctx: WaitUntilCtx): Promise<Response> {
    return handleWorkerFetch({
      request,
      env,
      ctx,
      openNext: (req, nextEnv, nextCtx) => generated.fetch(req, nextEnv, nextCtx),
    });
  },
  scheduled(controller: { cron: string }, env: WorkerEnv, ctx: WaitUntilCtx): Promise<void> {
    return handleWorkerScheduled(controller, env, ctx, {
      runAutoRestock: ({ env: workerEnv, ctx: workerCtx }) =>
        runAutoRestockSync({
          trigger: "CRON",
          baseUrl: workerEnv.GACOR_BASE_URL,
          token: workerEnv.GACOR_ROP_SIGNALS_TOKEN,
          r2Context: { env: workerEnv, ctx: workerCtx },
        }),
    });
  },
};

export default worker;

export class RtsSyncWorkflow extends WorkflowEntrypoint<WorkerEnv, JobParams> {
  async run(event: WorkflowEvent<JobParams>, step: WorkflowStep): Promise<void> {
    await runRtsWorkflow(step, this.env, event.payload.jobId);
  }
}

export class InputMengantarPullWorkflow extends WorkflowEntrypoint<WorkerEnv, JobParams> {
  async run(event: WorkflowEvent<JobParams>, step: WorkflowStep): Promise<void> {
    await runInputMengantarWorkflow(step, this.env, event.payload.jobId);
  }
}

export class ScalevSyncWorkflow extends WorkflowEntrypoint<WorkerEnv, JobParams> {
  async run(event: WorkflowEvent<JobParams>, step: WorkflowStep): Promise<void> {
    await runScalevWorkflow(step, this.env, event.payload.jobId);
  }
}

export class MengantarPickupSyncWorkflow extends WorkflowEntrypoint<WorkerEnv, JobParams> {
  async run(event: WorkflowEvent<JobParams>, step: WorkflowStep): Promise<void> {
    await runMengantarPickupWorkflow(step, this.env, event.payload.jobId);
  }
}
