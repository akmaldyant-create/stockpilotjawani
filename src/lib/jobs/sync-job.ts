import { randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  isStaleJob,
  sanitizeJobError,
  type SyncJobKind,
  type SyncJobRecord,
  type SyncJobStatus,
  type SyncJobStore,
  type SyncJobTrigger,
} from "@/lib/jobs/types";

type JobDb = PrismaClient | Prisma.TransactionClient;

function newId(): string {
  return `c${randomBytes(12).toString("hex")}`;
}

function asRecord(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

function toRecord(row: {
  id: string;
  kind: SyncJobKind;
  status: SyncJobStatus;
  trigger: SyncJobTrigger;
  triggeredById: string | null;
  progress: Prisma.JsonValue;
  result: Prisma.JsonValue | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  heartbeatAt: Date;
}): SyncJobRecord {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    trigger: row.trigger,
    triggeredById: row.triggeredById,
    progress: asRecord(row.progress),
    result: row.result == null ? null : asRecord(row.result),
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    heartbeatAt: row.heartbeatAt,
  };
}

export class PrismaSyncJobStore implements SyncJobStore {
  constructor(private readonly db: JobDb = prisma) {}

  async transact<T>(kind: SyncJobKind, fn: (store: SyncJobStore) => Promise<T>): Promise<T> {
    return (this.db as PrismaClient).$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`syncjob:${kind}`}))`;
      return fn(new PrismaSyncJobStore(tx));
    });
  }

  async findRunning(kind: SyncJobKind): Promise<SyncJobRecord[]> {
    const rows = await this.db.syncJob.findMany({
      where: { kind, status: "RUNNING" },
      orderBy: { startedAt: "desc" },
    });
    return rows.map(toRecord);
  }

  async findQueued(kind: SyncJobKind): Promise<SyncJobRecord[]> {
    const rows = await this.db.syncJob.findMany({
      where: { kind, status: "QUEUED" },
      orderBy: { startedAt: "asc" },
    });
    return rows.map(toRecord);
  }

  async findById(id: string): Promise<SyncJobRecord | null> {
    const row = await this.db.syncJob.findUnique({ where: { id } });
    return row ? toRecord(row) : null;
  }

  async findLatest(kind: SyncJobKind): Promise<SyncJobRecord | null> {
    const row = await this.db.syncJob.findFirst({
      where: { kind },
      orderBy: { startedAt: "desc" },
    });
    return row ? toRecord(row) : null;
  }

  async insert(input: Omit<SyncJobRecord, "id"> & { id?: string }): Promise<SyncJobRecord> {
    const row = await this.db.syncJob.create({
      data: {
        id: input.id ?? newId(),
        kind: input.kind,
        status: input.status,
        trigger: input.trigger,
        triggeredById: input.triggeredById,
        progress: input.progress as Prisma.InputJsonValue,
        result: input.result == null ? undefined : (input.result as Prisma.InputJsonValue),
        error: input.error,
        startedAt: input.startedAt,
        finishedAt: input.finishedAt,
        heartbeatAt: input.heartbeatAt,
      },
    });
    return toRecord(row);
  }

  async update(id: string, patch: Partial<Omit<SyncJobRecord, "id" | "kind">>): Promise<SyncJobRecord> {
    const row = await this.db.syncJob.update({
      where: { id },
      data: {
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.trigger ? { trigger: patch.trigger } : {}),
        ...(patch.triggeredById !== undefined ? { triggeredById: patch.triggeredById } : {}),
        ...(patch.progress ? { progress: patch.progress as Prisma.InputJsonValue } : {}),
        ...(patch.result !== undefined
          ? { result: patch.result == null ? Prisma.JsonNull : (patch.result as Prisma.InputJsonValue) }
          : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
        ...(patch.startedAt ? { startedAt: patch.startedAt } : {}),
        ...(patch.finishedAt !== undefined ? { finishedAt: patch.finishedAt } : {}),
        ...(patch.heartbeatAt ? { heartbeatAt: patch.heartbeatAt } : {}),
      },
    });
    return toRecord(row);
  }
}

export const prismaSyncJobStore = new PrismaSyncJobStore();

export interface StartJobInput {
  kind: SyncJobKind;
  trigger: SyncJobTrigger;
  triggeredById?: string | null;
  progress?: Record<string, unknown>;
}

async function expireStale(job: SyncJobRecord, store: SyncJobStore, now = new Date()): Promise<SyncJobRecord> {
  if (!isStaleJob(job, now.getTime())) return job;
  return store.update(job.id, { status: "FAILED", error: "stale", finishedAt: now });
}

/** Kalau ada RUNNING segar untuk kind yang sama, kembalikan job itu. Yang basi ditandai stale. */
export async function startJob(
  input: StartJobInput,
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<{ job: SyncJobRecord; reused: boolean }> {
  return store.transact(input.kind, async (tx) => {
    const running = await tx.findRunning(input.kind);
    const fresh = running.find((job) => !isStaleJob(job, now.getTime()));
    if (fresh) return { job: fresh, reused: true };
    for (const job of running) {
      if (isStaleJob(job, now.getTime())) await expireStale(job, tx, now);
    }
    const job = await tx.insert({
      kind: input.kind,
      status: "RUNNING",
      trigger: input.trigger,
        triggeredById: input.triggeredById ?? null,
        progress: { ...(input.progress ?? {}) },
        result: null,
      error: null,
      startedAt: now,
      finishedAt: null,
      heartbeatAt: now,
    });
    return { job, reused: false };
  });
}

export async function readJob(
  id: string,
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<SyncJobRecord | null> {
  const job = await store.findById(id);
  if (!job) return null;
  return expireStale(job, store, now);
}

export async function readLatestJob(
  kind: SyncJobKind,
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<SyncJobRecord | null> {
  const job = await store.findLatest(kind);
  if (!job) return null;
  return expireStale(job, store, now);
}

export async function updateProgress(
  jobId: string,
  patch: object,
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<SyncJobRecord | null> {
  const current = await store.findById(jobId);
  if (!current || current.status !== "RUNNING") return current;
  return store.update(jobId, {
    progress: { ...current.progress, ...(patch as Record<string, unknown>) },
    heartbeatAt: now,
  });
}

export async function touchJob(
  jobId: string,
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<void> {
  const current = await store.findById(jobId);
  if (!current || current.status !== "RUNNING") return;
  await store.update(jobId, { heartbeatAt: now });
}

export async function markJobSucceeded(
  jobId: string,
  result: object,
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<SyncJobRecord | null> {
  const current = await store.findById(jobId);
  if (!current || current.status !== "RUNNING") return current;
  const payload = { ...(result as Record<string, unknown>) };
  return store.update(jobId, {
    status: "SUCCEEDED",
    result: payload,
    error: null,
    finishedAt: now,
    heartbeatAt: now,
    progress: payload,
  });
}

export async function markJobFailed(
  jobId: string,
  error: unknown,
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<SyncJobRecord | null> {
  const current = await store.findById(jobId);
  if (!current || current.status !== "RUNNING") return current;
  return store.update(jobId, {
    status: "FAILED",
    error: sanitizeJobError(error),
    finishedAt: now,
    heartbeatAt: now,
  });
}
