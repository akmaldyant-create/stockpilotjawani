import { prismaSyncJobStore } from "@/lib/jobs/sync-job";
import { isStaleJob, type SyncJobRecord, type SyncJobStore, type SyncJobTrigger } from "@/lib/jobs/types";

export interface ScalevClaim {
  job: SyncJobRecord;
  /** true = job ini baru RUNNING dan pekerjaannya harus dimulai. */
  start: boolean;
}

function newestFresh(jobs: SyncJobRecord[], now: number): SyncJobRecord | undefined {
  return jobs
    .filter((job) => !isStaleJob(job, now))
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
}

function queuedRow(input: { wibDate: string; triggeredById?: string | null }, now: Date): Omit<SyncJobRecord, "id"> {
  return {
    kind: "SCALEV_SYNC",
    status: "QUEUED",
    trigger: "CRON",
    triggeredById: input.triggeredById ?? null,
    progress: { wibDate: input.wibDate },
    result: null,
    error: null,
    startedAt: now,
    finishedAt: null,
    heartbeatAt: now,
  };
}

/**
 * Satu pintu untuk cron dan tombol manual.
 * Tanggal yang sama, termasuk yang masih QUEUED, tidak dibuat dua kali.
 * Manual pada tanggal lain saat ada job segar mengembalikan busy.
 */
export async function beginScalevJob(
  input: { wibDate: string; trigger: SyncJobTrigger; triggeredById?: string | null },
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<ScalevClaim & { busy: boolean }> {
  return store.transact("SCALEV_SYNC", async (tx) => {
    const running = await tx.findRunning("SCALEV_SYNC");
    for (const job of running) {
      if (isStaleJob(job, now.getTime())) {
        await tx.update(job.id, { status: "FAILED", error: "stale", finishedAt: now });
      }
    }
    const fresh = newestFresh(await tx.findRunning("SCALEV_SYNC"), now.getTime());
    const queuedForDate = (await tx.findQueued("SCALEV_SYNC")).find((job) => job.progress.wibDate === input.wibDate);
    if (fresh) {
      if (fresh.progress.wibDate === input.wibDate) return { job: fresh, start: false, busy: false };
      if (input.trigger === "MANUAL") return { job: fresh, start: false, busy: true };
      if (queuedForDate) return { job: queuedForDate, start: false, busy: false };
      const job = await tx.insert(queuedRow(input, now));
      return { job, start: false, busy: false };
    }
    if (queuedForDate) {
      const job = await tx.update(queuedForDate.id, {
        status: "RUNNING",
        startedAt: now,
        heartbeatAt: now,
        finishedAt: null,
        error: null,
      });
      return { job, start: true, busy: false };
    }
    const job = await tx.insert({
      ...queuedRow(input, now),
      status: "RUNNING",
      trigger: input.trigger,
    });
    return { job, start: true, busy: false };
  });
}

/** Cron Scalev. Tanggal lain mengantri. Tanggal yang sama dipakai ulang. */
export async function claimScalevCron(
  input: { wibDate: string; triggeredById?: string | null },
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<ScalevClaim> {
  const claimed = await beginScalevJob({ ...input, trigger: "CRON" }, store, now);
  return { job: claimed.job, start: claimed.start };
}

/** Naikkan antrian cron tertua menjadi RUNNING. Pemanggil yang menjalankan kerjanya, tepat sekali. */
export async function promoteQueuedScalev(
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<SyncJobRecord | null> {
  return store.transact("SCALEV_SYNC", async (tx) => {
    const fresh = newestFresh(await tx.findRunning("SCALEV_SYNC"), now.getTime());
    if (fresh) return null;
    const next = (await tx.findQueued("SCALEV_SYNC"))
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())[0];
    if (!next) return null;
    return tx.update(next.id, {
      status: "RUNNING",
      startedAt: now,
      heartbeatAt: now,
      finishedAt: null,
      error: null,
    });
  });
}
