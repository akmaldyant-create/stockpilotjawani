"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SearchInput } from "@/components/ui/search-input";
import { RefreshCw, Store as StoreIcon, AlertTriangle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { InfoTip } from "@/components/info-tip";
import {
  SCALEV_SYNC_PROFILE,
  SyncJobProgressSlot,
  type SyncJobClient,
} from "@/features/packing-scan/sync-job-progress";
import { formatScalevSyncToast } from "@/features/sync-job/sync-toasts";
import { useSyncJobController } from "@/features/sync-job/use-sync-job";

interface ScalevStoreRow {
  id: string;
  scalevStoreId: number;
  name: string;
  customDomain: string | null;
  logoUrl: string | null;
  requireMapping: boolean;
}

interface SyncHealthState {
  missingDates: string[];
  checkedDays: number;
}

export default function ScalevStoresSettingsPage() {
  const [stores, setStores] = useState<ScalevStoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingStores, setSyncingStores] = useState(false);
  const [syncHealth, setSyncHealth] = useState<SyncHealthState | null>(null);
  const [togglePending, setTogglePending] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const scalevSync = useSyncJobController({
    kind: "SCALEV_SYNC",
    endpoint: "/api/scalev/sync",
    body: "{}",
  });

  const fetchStores = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/scalev-stores");
      if (!res.ok) throw new Error("Gagal load toko");
      const data: ScalevStoreRow[] = await res.json();
      setStores(data);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal load toko");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchSyncHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/scalev/sync-health");
      if (!res.ok) return;
      const data: SyncHealthState = await res.json();
      setSyncHealth(data);
    } catch {
      // Non-fatal: sync health strip is informational
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/scalev-stores")
      .then(async (res) => {
        if (!res.ok) throw new Error("Gagal load toko");
        return (await res.json()) as ScalevStoreRow[];
      })
      .then((data) => {
        if (active) setStores(data);
      })
      .catch((e) => {
        if (active) toast.error(e instanceof Error ? e.message : "Gagal load toko");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    fetch("/api/scalev/sync-health")
      .then((res) => (res.ok ? (res.json() as Promise<SyncHealthState>) : null))
      .then((data) => {
        if (active && data) setSyncHealth(data);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const handleTriggerScalevSync = async (targetDate?: string) => {
    const res = await scalevSync.start(
      targetDate ? JSON.stringify({ date: targetDate }) : "{}",
    );
    if (!res.ok) {
      toast.error(res.error);
    }
  };

  const handleScalevJobSettled = useCallback(
    (job: SyncJobClient) => {
      scalevSync.finish();
      if (job.status === "SUCCEEDED") {
        toast.success(formatScalevSyncToast(job.result ?? {}));
        void fetchSyncHealth();
        void fetch("/api/rop?refresh=1");
      } else if (job.status === "FAILED") {
        toast.error(job.error ?? "Sync Scalev gagal");
      }
    },
    [fetchSyncHealth, scalevSync],
  );

  const handleSyncStores = async () => {
    setSyncingStores(true);
    try {
      const res = await fetch("/api/scalev-stores/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Sync gagal");
      toast.success(`Sync stores: ${data.added} baru, ${data.updated} update`);
      await fetchStores();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync gagal");
    } finally {
      setSyncingStores(false);
    }
  };

  const handleToggle = async (store: ScalevStoreRow) => {
    setTogglePending((prev) => new Set(prev).add(store.id));
    const next = !store.requireMapping;
    try {
      const res = await fetch(`/api/scalev-stores/${store.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requireMapping: next }),
      });
      if (!res.ok) throw new Error("Gagal ubah status");
      setStores((prev) =>
        prev.map((s) => (s.id === store.id ? { ...s, requireMapping: next } : s))
      );
      toast.success(`${store.name}: ${next ? "disinkron" : "dilewati dari sync"}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal ubah status");
    } finally {
      setTogglePending((prev) => {
        const n = new Set(prev);
        n.delete(store.id);
        return n;
      });
    }
  };

  const totalOn = stores.filter((s) => s.requireMapping).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? stores.filter((s) => s.name.toLowerCase().includes(q) || (s.customDomain ?? "").toLowerCase().includes(q))
      : stores;
    // toko yang disinkron di atas, lalu alfabet
    return [...list].sort((a, b) => Number(b.requireMapping) - Number(a.requireMapping) || a.name.localeCompare(b.name));
  }, [stores, search]);

  return (
    <div className="space-y-4 max-w-5xl">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted shrink-0">
            <StoreIcon className="h-5 w-5" />
          </div>
          <div>
            <InfoTip
              tip="Toko yang aktif ditarik ordernya oleh sync harian. Yang nonaktif dilewati total."
              className="cursor-help"
            >
              <h1 className="text-[22px] font-semibold tracking-tight">Toko Scalev</h1>
            </InfoTip>
          </div>
        </div>
        <Button size="sm" onClick={handleSyncStores} disabled={syncingStores}>
          <RefreshCw className={`mr-1.5 h-4 w-4 ${syncingStores ? "animate-spin" : ""}`} />
          Sync dari Scalev
        </Button>
      </div>

      {syncHealth && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-[13px] ${
            syncHealth.missingDates.length > 0
              ? "border-warning-border bg-warning-muted/40 text-foreground"
              : "border-border bg-card text-foreground"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {syncHealth.missingDates.length > 0 ? (
              <AlertTriangle className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
            )}
            <InfoTip
              tip="Sync penjualan harian berjalan otomatis setiap hari jam 03:00 WIB untuk kebutuhan hitung ulang stok (ROP)."
              className="cursor-help"
            >
              {syncHealth.missingDates.length > 0 ? (
                <span>
                  <span className="font-medium">
                    {syncHealth.missingDates.length} hari belum ada data penjualan
                  </span>{" "}
                  <span className="text-muted-foreground">
                    ({syncHealth.missingDates.slice(0, 5).join(", ")}
                    {syncHealth.missingDates.length > 5
                      ? `, +${syncHealth.missingDates.length - 5} lainnya`
                      : ""}
                    )
                  </span>
                </span>
              ) : (
                <span>
                  Data penjualan {syncHealth.checkedDays} hari terakhir lengkap
                </span>
              )}
            </InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {syncHealth.missingDates.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  handleTriggerScalevSync(
                    syncHealth.missingDates[syncHealth.missingDates.length - 1],
                  )
                }
                disabled={scalevSync.syncing}
              >
                <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${scalevSync.syncing ? "animate-spin" : ""}`} />
                Tarik {syncHealth.missingDates[syncHealth.missingDates.length - 1]}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleTriggerScalevSync()}
              disabled={scalevSync.syncing}
            >
              <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${scalevSync.syncing ? "animate-spin" : ""}`} />
              Tarik Data Kemarin
            </Button>
          </div>
        </div>
      )}

      <SyncJobProgressSlot
        jobId={scalevSync.jobId}
        starting={scalevSync.starting}
        profile={SCALEV_SYNC_PROFILE}
        onDone={handleScalevJobSettled}
      />

      <div className="flex items-center gap-2 flex-wrap">
        <SearchInput
          size="default"
          containerClassName="flex-1 min-w-[160px] max-w-xs"
          aria-label="Cari toko atau domain"
          placeholder="Cari toko atau domain"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
        />
        <div className="flex items-center gap-1.5 ml-auto text-[12px]">
          <Badge variant="outline" className="font-normal">{stores.length} toko</Badge>
          <Badge className="bg-success-muted text-success border-success-border font-normal">{totalOn} aktif</Badge>
        </div>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-muted-foreground">Memuat...</div>
      ) : stores.length === 0 ? (
        <div className="py-16 text-center text-sm text-muted-foreground">
          Belum ada toko. Klik <span className="font-medium">&quot;Sync dari Scalev&quot;</span> di atas.
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-sm text-muted-foreground">Toko tidak ditemukan.</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((s) => {
            const on = s.requireMapping;
            return (
              <div
                key={s.id}
                className={`rounded-2xl border p-3.5 transition-colors ${
                  on ? "border-success-border bg-success-muted/40" : "border-border/60 bg-card"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {s.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={s.logoUrl} alt={s.name} className="h-9 w-9 rounded-lg object-cover border border-border/60 shrink-0" />
                  ) : (
                    <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-sm font-semibold text-muted-foreground shrink-0">
                      {s.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm truncate" title={s.name}>{s.name}</div>
                    <div className="text-[11px] text-muted-foreground truncate" title={s.customDomain ?? ""}>
                      {s.customDomain ?? `ID ${s.scalevStoreId}`}
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className={`text-[11px] font-medium ${on ? "text-success" : "text-muted-foreground"}`}>
                    {on ? "Disinkron" : "Dilewati"}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    onClick={() => handleToggle(s)}
                    disabled={togglePending.has(s.id)}
                    title={on ? "Matikan: lewati toko ini dari sync" : "Aktifkan: tarik order toko ini"}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-50 ${
                      on ? "bg-primary" : "bg-neutral-border"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-card shadow transition-transform ${
                        on ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
