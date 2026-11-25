export interface JobRunner {
  /** Jadwalkan kerja setelah respons HTTP. Jangan menjalankan kerja sebelum respons terkirim. */
  start(work: () => Promise<void>): void;
}

export function createJobRunner(schedule: (work: () => Promise<void>) => void): JobRunner {
  return {
    start(work) {
      schedule(work);
    },
  };
}
