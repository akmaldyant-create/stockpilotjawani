"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { SyncJobClient } from "@/features/packing-scan/sync-job-progress";

const START_TIMEOUT_MS = 30_000;

export function useRtsSyncJob(fetchStats: () => Promise<void> | void) {
  const [syncing, setSyncing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/sync-jobs?kind=RTS_SYNC");
        if (!res.ok) return;
        const data = await res.json() as { job?: { id: string; status: string } | null };
        if (cancelled || !data.job) return;
        if (data.job.status === "RUNNING" || data.job.status === "QUEUED") {
          setJobId(data.job.id);
          setSyncing(true);
        }
      } catch {
        // Halaman scan tetap jalan kalau status job tidak terbaca.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const finish = useCallback((job: SyncJobClient) => {
    setStarting(false);
    setSyncing(false);
    if (job.status === "FAILED") {
      toast.error(job.error || "Sync RTS gagal");
      return;
    }
    const result = job.result;
    if (result?.fetchComplete === false) {
      toast.warning("Sync RTS belum lengkap. Data yang sudah terambil tetap disimpan.");
      void fetchStats();
      return;
    }
    const detail = `${result?.upserted ?? 0} di-upsert, ${result?.deleted ?? 0} dihapus, ${result?.fetched ?? 0} dari API`;
    toast.success(`Sync RTS Mengantar selesai — ${detail}`);
    void fetchStats();
  }, [fetchStats]);

  const start = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    setStarting(true);
    setJobId(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), START_TIMEOUT_MS);
    try {
      const res = await fetch("/api/mengantar/returns/sync", {
        method: "POST",
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null) as { error?: unknown; jobId?: string } | null;
      if (!res.ok || !data?.jobId) {
        toast.error(typeof data?.error === "string" ? data.error : "Sync RTS gagal");
        setSyncing(false);
        setStarting(false);
        return;
      }
      setJobId(data.jobId);
      setStarting(false);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        toast.error("Sync RTS terlalu lama dan dihentikan. Coba lagi.");
      } else {
        toast.error("Gagal menghubungi server");
      }
      setSyncing(false);
      setStarting(false);
    } finally {
      clearTimeout(timer);
    }
  }, [syncing]);

  return { syncing, starting, jobId, start, finish };
}
