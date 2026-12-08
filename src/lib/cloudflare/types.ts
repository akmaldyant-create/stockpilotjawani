import type { HqServiceBinding } from "@/lib/bosbot-hq-client";
import type { SyncJobKind } from "@/lib/jobs/types";

export interface WorkflowInstanceBinding {
  create(options: { params: { jobId: string } }): Promise<unknown>;
}

export interface HyperdriveBinding {
  connectionString: string;
}

export interface R2ObjectBodyLike {
  text(): Promise<string>;
  arrayBuffer?: () => Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head?: (key: string) => Promise<{ httpMetadata?: { contentType?: string } } | null>;
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

export interface WorkerEnv {
  HYPERDRIVE: HyperdriveBinding;
  DATABASE_URL?: string;
  BOSBOT_HQ?: HqServiceBinding;
  BOSBOT_HQ_PUBLIC_URL?: string;
  BOSBOT_SSO_SECRET?: string;
  GACOR_BASE_URL?: string;
  GACOR_ROP_SIGNALS_TOKEN?: string;
  NEXT_INC_CACHE_R2_BUCKET?: R2BucketLike;
  RtsSyncWorkflow: WorkflowInstanceBinding;
  InputMengantarPullWorkflow: WorkflowInstanceBinding;
  ScalevSyncWorkflow: WorkflowInstanceBinding;
  MengantarPickupSyncWorkflow: WorkflowInstanceBinding;
}

export const WORKFLOW_BINDING: Record<SyncJobKind, keyof WorkerEnv> = {
  RTS_SYNC: "RtsSyncWorkflow",
  INPUT_MENGANTAR_PULL: "InputMengantarPullWorkflow",
  SCALEV_SYNC: "ScalevSyncWorkflow",
  MENGANTAR_PICKUP_SYNC: "MengantarPickupSyncWorkflow",
};

export const AUTO_RESTOCK_CRON = "0 3,6,11 * * *";

/** Sama dengan `triggers.crons` wrangler top-level dan production. Path hanya dokumentasi; scheduled tidak memanggil HTTP. */
export const CRON_TO_KIND = {
  "0 20 * * *": "SCALEV_SYNC",
  "15 20 * * *": "MENGANTAR_PICKUP_SYNC",
  "0 0 * * *": "RTS_SYNC",
} as const satisfies Record<string, SyncJobKind>;

export const WRANGLER_CRONS = [
  ...Object.keys(CRON_TO_KIND),
  AUTO_RESTOCK_CRON,
] as const;

export const CRON_TO_PATH = {
  "0 20 * * *": "/api/scalev/sync",
  "15 20 * * *": "/api/mengantar/sync",
  "0 0 * * *": "/api/mengantar/returns/sync",
  "0 3,6,11 * * *": "/api/rop/sync-restock",
} as const;

export interface WaitUntilCtx {
  waitUntil(promise: Promise<unknown>): void;
}
