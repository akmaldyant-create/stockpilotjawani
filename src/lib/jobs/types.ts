export const SYNC_JOB_KINDS = [
  "RTS_SYNC",
  "INPUT_MENGANTAR_PULL",
  "SCALEV_SYNC",
  "MENGANTAR_PICKUP_SYNC",
] as const;

export const SYNC_JOB_STATUSES = ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED"] as const;
export const SYNC_JOB_TRIGGERS = ["MANUAL", "CRON"] as const;

export type SyncJobKind = (typeof SYNC_JOB_KINDS)[number];
export type SyncJobStatus = (typeof SYNC_JOB_STATUSES)[number];
export type SyncJobTrigger = (typeof SYNC_JOB_TRIGGERS)[number];

/** Job RUNNING yang detaknya lebih lama dari ini ditandai gagal saat dibaca. */
export const STALE_AFTER_MS = 10 * 60 * 1000;

export interface SyncJobRecord {
  id: string;
  kind: SyncJobKind;
  status: SyncJobStatus;
  trigger: SyncJobTrigger;
  triggeredById: string | null;
  progress: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  heartbeatAt: Date;
}

export interface SyncJobStore {
  transact<T>(kind: SyncJobKind, fn: (store: SyncJobStore) => Promise<T>): Promise<T>;
  findRunning(kind: SyncJobKind): Promise<SyncJobRecord[]>;
  findQueued(kind: SyncJobKind): Promise<SyncJobRecord[]>;
  findById(id: string): Promise<SyncJobRecord | null>;
  findLatest(kind: SyncJobKind): Promise<SyncJobRecord | null>;
  insert(input: Omit<SyncJobRecord, "id"> & { id?: string }): Promise<SyncJobRecord>;
  update(id: string, patch: Partial<Omit<SyncJobRecord, "id" | "kind">>): Promise<SyncJobRecord>;
}

export function isSyncJobKind(value: string | null): value is SyncJobKind {
  return SYNC_JOB_KINDS.some((kind) => kind === value);
}

export function isStaleJob(
  job: { status: SyncJobStatus; heartbeatAt: Date },
  now = Date.now(),
): boolean {
  return job.status === "RUNNING" && now - job.heartbeatAt.getTime() > STALE_AFTER_MS;
}

/** Pesan error yang boleh disimpan. URL dan kredensial koneksi tidak ikut. */
export function sanitizeJobError(error: unknown): string {
  const raw = error instanceof Error ? error.message : "Unknown";
  return raw.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]").slice(0, 500);
}
