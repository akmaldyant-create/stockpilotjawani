import { sanitizeJobError } from "@/lib/jobs/types";

export interface JobStartOptions {
  /**
   * Berapa kali kerja diulang setelah gagal.
   * 0 = sekali jalan. Gagal langsung, tidak dijadwalkan lagi.
   */
  retries?: number;
  /** Dipanggil sekali setelah percobaan habis. Kerja yang menelan error sendiri tidak masuk ke sini. */
  onFailure?: (error: unknown) => Promise<void> | void;
  /**
   * Dipakai runner Cloudflare untuk `env.<WF>.create({ params: { jobId } })`.
   * Runner Vercel mengabaikan field ini dan tetap menjalankan `work`.
   */
  jobId?: string;
}

export interface JobRunner {
  /** Jadwalkan kerja setelah respons HTTP. Jangan menjalankan kerja sebelum respons terkirim. */
  start(work: () => Promise<void>, options?: JobStartOptions): void;
}

/** Jalankan `work` sekali, lalu ulang paling banyak `retries` kali kalau melempar. */
export async function runAttempts(work: () => Promise<void>, retries: number): Promise<void> {
  const extra = Number.isFinite(retries) && retries > 0 ? Math.floor(retries) : 0;
  let last: unknown;
  for (let attempt = 0; attempt <= extra; attempt += 1) {
    try {
      await work();
      return;
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

export function createJobRunner(schedule: (work: () => Promise<void>) => void): JobRunner {
  return {
    start(work, options) {
      const retries = options?.retries ?? 0;
      schedule(async () => {
        try {
          await runAttempts(work, retries);
        } catch (error) {
          if (options?.onFailure) await options.onFailure(error);
          else console.error(sanitizeJobError(error));
        }
      });
    },
  };
}
