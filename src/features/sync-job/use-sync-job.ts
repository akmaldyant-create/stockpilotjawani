"use client";

import { useCallback, useEffect, useState } from "react";

const START_TIMEOUT_MS = 30_000;

export type SyncStartResult =
  | { ok: true; jobId: string }
  | { ok: false; error: string };

export function useSyncJobController(options: {
  kind: string;
  endpoint: string;
  body?: string;
}) {
  const [syncing, setSyncing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/sync-jobs?kind=${encodeURIComponent(options.kind)}`);
        if (!res.ok) return;
        const data = await res.json() as { job?: { id: string; status: string } | null };
        if (cancelled || !data.job) return;
        if (data.job.status === "RUNNING" || data.job.status === "QUEUED") {
          setJobId(data.job.id);
          setSyncing(true);
        }
      } catch {
        // Halaman tetap jalan kalau status job tidak terbaca.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [options.kind]);

  const start = useCallback(async (overrideBody?: string): Promise<SyncStartResult> => {
    if (syncing) return { ok: false, error: "Sync masih berjalan" };
    setSyncing(true);
    setStarting(true);
    setJobId(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), START_TIMEOUT_MS);
    const reqBody = overrideBody ?? options.body;
    try {
      const res = await fetch(options.endpoint, {
        method: "POST",
        headers: reqBody ? { "Content-Type": "application/json" } : undefined,
        body: reqBody,
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null) as { error?: unknown; jobId?: string } | null;
      if (!res.ok || !data?.jobId) {
        setSyncing(false);
        setStarting(false);
        return { ok: false, error: typeof data?.error === "string" ? data.error : "Gagal memulai" };
      }
      setJobId(data.jobId);
      setStarting(false);
      return { ok: true, jobId: data.jobId };
    } catch (error) {
      setSyncing(false);
      setStarting(false);
      if (error instanceof Error && error.name === "AbortError") {
        return { ok: false, error: "timeout" };
      }
      return { ok: false, error: "network" };
    } finally {
      clearTimeout(timer);
    }
  }, [options.body, options.endpoint, syncing]);

  const finish = useCallback(() => {
    setStarting(false);
    setSyncing(false);
  }, []);

  return { syncing, starting, jobId, start, finish };
}
