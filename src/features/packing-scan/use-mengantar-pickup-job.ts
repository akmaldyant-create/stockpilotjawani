"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { errorToastOptions } from "@/components/ui/sonner";
import { MENGANTAR_PICKUP_PROFILE, type SyncJobClient } from "@/features/packing-scan/sync-job-progress";
import { formatMengantarPickupToast } from "@/features/sync-job/sync-toasts";
import { useSyncJobController } from "@/features/sync-job/use-sync-job";

function withRecovery(message: string, recovery: string) {
  if (/periksa|coba lagi|lalu |ulangi|muat ulang|lanjut ke/i.test(message)) return message;
  const base = /[.!?…]$/.test(message) ? message : `${message}.`;
  return `${base} ${recovery}`;
}

export function useMengantarPickupJob(options: {
  fetchStats: () => Promise<void> | void;
  fetchPending: () => Promise<void> | void;
  showPending: boolean;
}) {
  const job = useSyncJobController({ kind: "MENGANTAR_PICKUP_SYNC", endpoint: "/api/mengantar/sync" });

  const start = useCallback(async () => {
    const result = await job.start();
    if (result.ok) return;
    const message = result.error === "network"
      ? "Server tidak terjangkau. Periksa koneksi lalu coba sinkron lagi."
      : result.error === "timeout"
        ? "Sinkron terlalu lama dan dihentikan. Coba lagi."
        : result.error;
    toast.error(withRecovery(message, "Periksa koneksi lalu coba sinkron lagi."), errorToastOptions);
  }, [job]);

  const finish = useCallback((done: SyncJobClient) => {
    job.finish();
    if (done.status === "FAILED") {
      toast.error(
        withRecovery(done.error || "Sinkron gagal", "Periksa koneksi lalu coba sinkron lagi."),
        errorToastOptions,
      );
      return;
    }
    toast.success(formatMengantarPickupToast(done.result ?? {}));
    void options.fetchStats();
    if (options.showPending) void options.fetchPending();
  }, [job, options]);

  return { ...job, start, finish, profile: MENGANTAR_PICKUP_PROFILE };
}
