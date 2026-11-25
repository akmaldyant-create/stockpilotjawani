"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

export type SyncJobPhase = "empty" | "loading" | "running" | "success" | "error";

export interface SyncJobViewModel {
  pages: number;
  totalPages: number | null;
  upserted: number;
  skipped: number;
  error: string | null;
}

export interface SyncJobClient {
  id: string;
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
  progress: unknown;
  result: { fetchComplete?: boolean; upserted?: number; deleted?: number; fetched?: number } | null;
  error: string | null;
}

const EMPTY_MODEL: SyncJobViewModel = {
  pages: 0,
  totalPages: null,
  upserted: 0,
  skipped: 0,
  error: null,
};

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function syncJobViewModel(progress: unknown, error: string | null): SyncJobViewModel {
  const source = progress && typeof progress === "object" ? (progress as Record<string, unknown>) : {};
  const pages = num(source.pages);
  const fetchComplete = source.fetchComplete === true;
  const skipped = num(source.skippedNotArrived)
    + num(source.skippedNoResi)
    + num(source.skippedNoWarehouse)
    + num(source.skippedNoMapping)
    + num(source.skippedStaleRts);
  return {
    pages,
    totalPages: fetchComplete ? pages : null,
    upserted: num(source.created) + num(source.fullUpdated) + num(source.claimUpdated),
    skipped,
    error,
  };
}

export function SyncJobProgressView({
  phase,
  model,
}: {
  phase: SyncJobPhase;
  model: SyncJobViewModel;
}) {
  const title = phase === "empty"
    ? "Belum ada sync RTS"
    : phase === "loading"
      ? "Menyiapkan sync RTS…"
      : phase === "running"
        ? "Sync RTS berjalan"
        : phase === "success"
          ? "Sync RTS selesai"
          : "Sync RTS gagal";
  const titleClass = phase === "success"
    ? "text-success"
    : phase === "error"
      ? "text-danger"
      : "text-foreground";

  return (
    <div
      className="rounded-2xl border border-border bg-card px-3 py-2.5 shadow-sm"
      role="status"
      aria-live="polite"
      data-phase={phase}
    >
      <div className="flex items-center justify-between gap-2">
        <p className={`text-[13px] font-medium ${titleClass}`}>{title}</p>
        {phase === "loading" || phase === "running" ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-info" aria-hidden="true" />
        ) : null}
      </div>
      {phase === "empty" ? (
        <p className="mt-1 text-[12px] text-muted-foreground">Belum ada job.</p>
      ) : (
        <dl className="mt-1.5 grid grid-cols-3 gap-2 text-[12px]">
          <div>
            <dt className="text-muted-foreground">Halaman</dt>
            <dd className="font-mono text-[13px] text-foreground">
              {model.pages} / {model.totalPages ?? "…"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Di-upsert</dt>
            <dd className="font-mono text-[13px] text-foreground">{model.upserted}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Dilewati</dt>
            <dd className="font-mono text-[13px] text-foreground">{model.skipped}</dd>
          </div>
        </dl>
      )}
      {phase === "error" && model.error ? (
        <p className="mt-1.5 text-[12px] text-danger">{model.error}</p>
      ) : null}
    </div>
  );
}

/** HTTP gagal atau body kosong bukan akhir job. Hanya status terminal dari server yang menghentikan poll. */
export function pollDecision(input: { ok: boolean; status?: string | null }): "retry" | "continue" | "done" {
  if (!input.ok || !input.status) return "retry";
  if (input.status === "SUCCEEDED" || input.status === "FAILED") return "done";
  return "continue";
}

export function SyncJobProgress({
  jobId,
  onDone,
}: {
  jobId: string;
  onDone: (job: SyncJobClient) => void;
}) {
  const [job, setJob] = useState<SyncJobClient | null>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = { current: false };

    const tick = async () => {
      try {
        const res = await fetch(`/api/sync-jobs/${jobId}`);
        const data = await res.json().catch(() => null) as { job?: SyncJobClient; error?: unknown } | null;
        if (cancelled) return;
        const decision = pollDecision({ ok: res.ok && !!data?.job, status: data?.job?.status });
        if (decision === "retry") {
          timer = setTimeout(() => { void tick(); }, 2000);
          return;
        }
        if (data?.job) setJob(data.job);
        if (decision === "done" && data?.job) {
          if (!done.current) {
            done.current = true;
            onDoneRef.current(data.job);
          }
          return;
        }
        timer = setTimeout(() => { void tick(); }, 2000);
      } catch {
        if (!cancelled) timer = setTimeout(() => { void tick(); }, 2000);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId]);

  if (!job || job.status === "QUEUED" || job.status === "RUNNING") {
    const phase = job ? "running" : "loading";
    return <SyncJobProgressView phase={phase} model={job ? syncJobViewModel(job.progress, null) : EMPTY_MODEL} />;
  }
  if (job.status === "FAILED") {
    return <SyncJobProgressView phase="error" model={syncJobViewModel(job.progress, job.error)} />;
  }
  return <SyncJobProgressView phase="success" model={syncJobViewModel(job.result ?? job.progress, null)} />;
}
