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
  result: Record<string, unknown> | null;
  error: string | null;
}

export interface SyncJobProfile {
  emptyTitle: string;
  loadingTitle: string;
  runningTitle: string;
  successTitle: string;
  errorTitle: string;
  emptyHint: string;
  columns: Array<{ label: string; value: (source: Record<string, unknown>) => string }>;
}

function sourceOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function orderPair(source: Record<string, unknown>): string {
  const done = num(source.ordersProcessed);
  const total = typeof source.ordersTotal === "number" ? source.ordersTotal : null;
  return `${done} / ${total ?? "…"}`;
}

export const INPUT_MENGANTAR_PULL_PROFILE: SyncJobProfile = {
  emptyTitle: "Belum ada tarikan",
  loadingTitle: "Menyiapkan tarikan…",
  runningTitle: "Tarik order berjalan",
  successTitle: "Tarik order selesai",
  errorTitle: "Tarik order gagal",
  emptyHint: "Belum ada job.",
  columns: [
    { label: "Order", value: orderPair },
    {
      label: "Skor dicek",
      value: (source) => {
        const done = num(source.scoresChecked);
        const total = typeof source.scoresTotal === "number" ? source.scoresTotal : null;
        return `${done} / ${total ?? "…"}`;
      },
    },
    {
      label: "Siap",
      value: (source) => {
        const counts = sourceOf(source.counts);
        return String(num(counts.ready));
      },
    },
  ],
};

export const SCALEV_SYNC_PROFILE: SyncJobProfile = {
  emptyTitle: "Belum ada sync Scalev",
  loadingTitle: "Menyiapkan sync Scalev…",
  runningTitle: "Sync Scalev berjalan",
  successTitle: "Sync Scalev selesai",
  errorTitle: "Sync Scalev gagal",
  emptyHint: "Belum ada job.",
  columns: [
    { label: "Order", value: orderPair },
    { label: "Sales", value: (source) => String(num(source.processed)) },
    { label: "Belum mapping", value: (source) => String(Array.isArray(source.unmapped) ? source.unmapped.length : 0) },
  ],
};

export const MENGANTAR_PICKUP_PROFILE: SyncJobProfile = {
  emptyTitle: "Belum ada sinkron Mengantar",
  loadingTitle: "Menyiapkan sinkron Mengantar…",
  runningTitle: "Sinkron Mengantar berjalan",
  successTitle: "Sinkron Mengantar selesai",
  errorTitle: "Sinkron Mengantar gagal",
  emptyHint: "Belum ada job.",
  columns: [
    { label: "Order", value: orderPair },
    { label: "Baru", value: (source) => String(num(source.upserted)) },
    { label: "Dihapus", value: (source) => String(num(source.deleted)) },
  ],
};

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

export function formatRtsSyncToastDetail(result: Record<string, unknown> | null | undefined): string {
  const model = syncJobViewModel(result, null);
  return `${model.upserted} di-upsert, ${num(result?.deleted)} dihapus, ${num(result?.fetched)} dari API`;
}

export function SyncJobProgressView({
  phase,
  model,
  profile,
  source,
}: {
  phase: SyncJobPhase;
  model: SyncJobViewModel;
  profile?: SyncJobProfile;
  source?: Record<string, unknown>;
}) {
  const title = profile
    ? phase === "empty"
      ? profile.emptyTitle
      : phase === "loading"
        ? profile.loadingTitle
        : phase === "running"
          ? profile.runningTitle
          : phase === "success"
            ? profile.successTitle
            : profile.errorTitle
    : phase === "empty"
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
        <p className="mt-1 text-[12px] text-muted-foreground">{profile?.emptyHint ?? "Belum ada job."}</p>
      ) : profile ? (
        <dl className="mt-1.5 grid grid-cols-3 gap-2 text-[12px]">
          {profile.columns.map((column) => (
            <div key={column.label}>
              <dt className="text-muted-foreground">{column.label}</dt>
              <dd className="font-mono text-[13px] text-foreground">{column.value(source ?? {})}</dd>
            </div>
          ))}
        </dl>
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

export const SYNC_JOB_POLL_FAILURE_LIMIT = 5;

export function pollErrorMessage(httpStatus?: number): string {
  if (httpStatus === 404) return "Job tidak ditemukan.";
  return "Status sync tidak terbaca. Muat ulang halaman.";
}

/**
 * HTTP gagal atau body kosong bukan akhir job, sampai 404 atau batas gagal berturut-turut.
 * Hanya status terminal dari server yang menghentikan poll sebagai selesai.
 */
export function pollDecision(input: {
  ok: boolean;
  httpStatus?: number;
  status?: string | null;
  consecutiveFailures?: number;
}): "retry" | "continue" | "done" | "error" {
  if (input.httpStatus === 404) return "error";
  const failures = input.consecutiveFailures ?? 0;
  if (!input.ok || !input.status) {
    return failures + 1 >= SYNC_JOB_POLL_FAILURE_LIMIT ? "error" : "retry";
  }
  if (input.status === "SUCCEEDED" || input.status === "FAILED") return "done";
  return "continue";
}

export function SyncJobProgressSlot({
  starting,
  jobId,
  profile,
  onDone,
}: {
  starting: boolean;
  jobId: string | null;
  profile?: SyncJobProfile;
  onDone: (job: SyncJobClient) => void;
}) {
  if (starting && !jobId) {
    return <SyncJobProgressView phase="loading" model={EMPTY_MODEL} profile={profile} source={{}} />;
  }
  if (!jobId) return null;
  return <SyncJobProgress jobId={jobId} profile={profile} onDone={onDone} />;
}

export function SyncJobProgress({
  jobId,
  onDone,
  profile,
}: {
  jobId: string;
  onDone: (job: SyncJobClient) => void;
  profile?: SyncJobProfile;
}) {
  const [job, setJob] = useState<SyncJobClient | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const done = { current: false };

    const stopWithError = (message: string) => {
      setPollError(message);
      if (!done.current) {
        done.current = true;
        onDoneRef.current({
          id: jobId,
          status: "FAILED",
          progress: {},
          result: null,
          error: message,
        });
      }
    };

    const tick = async () => {
      try {
        const res = await fetch(`/api/sync-jobs/${jobId}`);
        const data = await res.json().catch(() => null) as { job?: SyncJobClient; error?: unknown } | null;
        if (cancelled) return;
        const decision = pollDecision({
          ok: res.ok && !!data?.job,
          httpStatus: res.status,
          status: data?.job?.status,
          consecutiveFailures: failures,
        });
        if (decision === "error") {
          stopWithError(pollErrorMessage(res.status));
          return;
        }
        if (decision === "retry") {
          failures += 1;
          timer = setTimeout(() => { void tick(); }, 2000);
          return;
        }
        failures = 0;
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
        if (cancelled) return;
        const decision = pollDecision({ ok: false, consecutiveFailures: failures });
        if (decision === "error") {
          stopWithError(pollErrorMessage());
          return;
        }
        failures += 1;
        timer = setTimeout(() => { void tick(); }, 2000);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId]);

  if (pollError) {
    return (
      <SyncJobProgressView
        phase="error"
        profile={profile}
        source={sourceOf(job?.progress)}
        model={syncJobViewModel(job?.progress, pollError)}
      />
    );
  }
  if (!job || job.status === "QUEUED" || job.status === "RUNNING") {
    const phase = job ? "running" : "loading";
    const source = sourceOf(job?.progress);
    return (
      <SyncJobProgressView
        phase={phase}
        profile={profile}
        source={source}
        model={job ? syncJobViewModel(job.progress, null) : EMPTY_MODEL}
      />
    );
  }
  if (job.status === "FAILED") {
    return (
      <SyncJobProgressView
        phase="error"
        profile={profile}
        source={sourceOf(job.progress)}
        model={syncJobViewModel(job.progress, job.error)}
      />
    );
  }
  const successSource = sourceOf(job.result ?? job.progress);
  return (
    <SyncJobProgressView
      phase="success"
      profile={profile}
      source={successSource}
      model={syncJobViewModel(successSource, null)}
    />
  );
}
