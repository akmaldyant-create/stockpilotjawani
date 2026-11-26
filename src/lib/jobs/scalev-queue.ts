import { prismaSyncJobStore } from "@/lib/jobs/sync-job";
import { isStaleJob, type SyncJobRecord, type SyncJobStore } from "@/lib/jobs/types";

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

/**
 * Cron Scalev untuk tanggal lain tidak boleh hilang di belakang job yang sedang jalan.
 * Job tanggal yang sama tetap dipakai ulang. Tombol manual tidak lewat sini.
 */
export async function claimScalevCron(
  input: { wibDate: string; triggeredById?: string | null },
  store: SyncJobStore = prismaSyncJobStore,
  now = new Date(),
): Promise<ScalevClaim> {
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
      if (fresh.progress.wibDate === input.wibDate) return { job: fresh, start: false };
      if (queuedForDate) return { job: queuedForDate, start: false };
      const job = await tx.insert({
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
      });
      return { job, start: false };
    }
    if (queuedForDate) {
      const job = await tx.update(queuedForDate.id, {
        status: "RUNNING",
        startedAt: now,
        heartbeatAt: now,
        finishedAt: null,
        error: null,
      });
      return { job, start: true };
    }
    const job = await tx.insert({
      kind: "SCALEV_SYNC",
      status: "RUNNING",
      trigger: "CRON",
      triggeredById: input.triggeredById ?? null,
      progress: { wibDate: input.wibDate },
      result: null,
      error: null,
      startedAt: now,
      finishedAt: null,
      heartbeatAt: now,
    });
    return { job, start: true };
  });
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
