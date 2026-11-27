interface CloudflareWorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

declare module "cloudflare:workers" {
  export interface WorkflowStepConfig {
    retries?: {
      limit: number;
      delay: string | number;
      backoff?: "constant" | "linear" | "exponential";
    };
    timeout?: string | number;
  }

  export interface WorkflowStep {
    do<T>(name: string, callback: () => Promise<T>): Promise<T>;
    do<T>(name: string, config: WorkflowStepConfig, callback: () => Promise<T>): Promise<T>;
  }

  export interface WorkflowEvent<T> {
    payload: T;
    timestamp: Date;
    instanceId: string;
  }

  export abstract class WorkflowEntrypoint<Env = unknown, T = unknown> {
    ctx: CloudflareWorkerContext;
    env: Env;
    constructor(ctx: CloudflareWorkerContext, env: Env);
    abstract run(event: WorkflowEvent<T>, step: WorkflowStep): Promise<unknown>;
  }
}
