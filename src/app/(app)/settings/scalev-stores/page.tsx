"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { RefreshCw, Search, Store as StoreIcon } from "lucide-react";
import { toast } from "sonner";
import { InfoTip } from "@/components/info-tip";

interface ScalevStoreRow {
  id: string;
  scalevStoreId: number;
  name: string;
  customDomain: string | null;
  logoUrl: string | null;
  requireMapping: boolean;
}

export default function ScalevStoresSettingsPage() {
  const [stores, setStores] = useState<ScalevStoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingStores, setSyncingStores] = useState(false);
  const [togglePending, setTogglePending] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");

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

  useEffect(() => {
    fetchStores();
  }, [fetchStores]);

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
            <div className="flex items-center gap-1.5">
              <h1 className="text-[22px] font-extrabold tracking-tight">Toko Scalev</h1>
              <InfoTip label="Info Toko Scalev">
                Toko yang aktif ditarik ordernya oleh sync harian. Yang nonaktif dilewati total.
              </InfoTip>
            </div>
          </div>
        </div>
        <Button size="sm" onClick={handleSyncStores} disabled={syncingStores}>
          <RefreshCw className={`mr-1.5 h-4 w-4 ${syncingStores ? "animate-spin" : ""}`} />
          Sync dari Scalev
        </Button>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[160px] max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Cari toko / domain..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 text-[13px] rounded-lg"
          />
        </div>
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
