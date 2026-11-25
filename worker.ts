import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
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
// @ts-ignore generated worker, boleh belum ada saat typecheck
import generated, { DOQueueHandler, DOShardedTagCache } from "./.open-next/worker.js";

export { DOQueueHandler, DOShardedTagCache };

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
    return handleWorkerScheduled(controller, env, ctx);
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
