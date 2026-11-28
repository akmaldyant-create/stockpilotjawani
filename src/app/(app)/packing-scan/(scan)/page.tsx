"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Package, CheckCircle, Keyboard, Camera, UserCircle2, Loader2, Volume2, VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { errorToastOptions } from "@/components/ui/sonner";
import { effectiveFeatures } from "@/lib/features";
import { isOpsOrAbove } from "@/lib/roles";
import { useLiveStatus } from "@/lib/live-status";
import { PendingPackingView, type PendingPackingOrder } from "@/features/packing-scan/pending-packing-view";
import { ScanFeedbackCard, type ScanSuccessData } from "@/features/packing-scan/scan-feedback-card";
import { playScanErrorSound, playScanSuccessSound } from "@/features/packing-scan/scan-sound";
import { SyncMengantarButton } from "@/features/packing-scan/sync-mengantar-button";

function asErrorText(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function withRecovery(message: string, recovery: string) {
  if (/periksa|coba lagi|lalu |ulangi|muat ulang|lanjut ke/i.test(message)) return message;
  const base = /[.!?…]$/.test(message) ? message : `${message}.`;
  return `${base} ${recovery}`;
}

const BarcodeScanner = dynamic(
  () => import("@/components/packing/barcode-scanner").then((m) => m.BarcodeScanner),
  { ssr: false, loading: () => <div className="bg-black rounded-lg min-h-[200px] flex items-center justify-center text-white/60 text-sm">Memuat scanner…</div> }
);

interface Stats {
  pending: number;
  scannedToday: number;
}

export default function PackingScanPage() {
  const { data: session } = useSession();
  const userFeatures = effectiveFeatures(session?.user?.role, session?.user?.allowedFeatures);
  const canUpload = userFeatures.includes("upload");
  const canDeleteResi = isOpsOrAbove(session?.user?.role);
  const canOpenProduct = userFeatures.includes("products");
  const accountName = session?.user?.name?.trim() || "";

  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualResi, setManualResi] = useState("");
  const [resiHint, setResiHint] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const [scanning, setScanning] = useState(false);
  const scanningRef = useRef(false);
  const syncingRef = useRef(false);
  const deletingRef = useRef(false);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [lastSuccess, setLastSuccess] = useState<ScanSuccessData | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Pending list state
  const [showPending, setShowPending] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<PendingPackingOrder[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [pendingPage, setPendingPage] = useState(1);
  const [pendingTotalPages, setPendingTotalPages] = useState(1);
  const [pendingSearch, setPendingSearch] = useState("");
  const [pendingWarehouse, setPendingWarehouse] = useState("");
  const [pendingChannel, setPendingChannel] = useState("");
  const [pendingDateFrom, setPendingDateFrom] = useState("");
  const [pendingDateTo, setPendingDateTo] = useState("");
  const [pendingLoading, setPendingLoading] = useState(false);
  const [pendingError, setPendingError] = useState(false);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch("/api/packing-scan/stats");
      if (res.ok) setStats(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/packing-scan/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (active && d) setStats(d); })
      .catch(() => {});
    fetch("/api/warehouses")
      .then((r) => r.json())
      .then((d) => { if (active && Array.isArray(d)) setWarehouses(d); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
  }, []);

  const fetchPending = useCallback(async () => {
    setPendingLoading(true);
    const params = new URLSearchParams({ page: pendingPage.toString(), status: "PENDING" });
    if (pendingSearch) params.set("search", pendingSearch);
    if (pendingWarehouse && pendingWarehouse !== "all") params.set("warehouseId", pendingWarehouse);
    if (pendingChannel && pendingChannel !== "all") params.set("channel", pendingChannel);
    if (pendingDateFrom) params.set("dateFrom", pendingDateFrom);
    if (pendingDateTo) params.set("dateTo", pendingDateTo);
    try {
      const res = await fetch(`/api/packing-scan?${params}`);
      if (!res.ok) throw new Error(`Packing list ${res.status}`);
      const data = await res.json();
      setPendingOrders(Array.isArray(data.orders) ? data.orders : []);
      setPendingTotal(typeof data.total === "number" ? data.total : 0);
      setPendingTotalPages(typeof data.totalPages === "number" ? data.totalPages : 1);
      setPendingError(false);
    } catch {
      setPendingError(true);
    } finally {
      setPendingLoading(false);
    }
  }, [pendingPage, pendingSearch, pendingWarehouse, pendingChannel, pendingDateFrom, pendingDateTo]);

  useEffect(() => {
    if (!showPending) return;
    let active = true;
    const params = new URLSearchParams({ page: pendingPage.toString(), status: "PENDING" });
    if (pendingSearch) params.set("search", pendingSearch);
    if (pendingWarehouse && pendingWarehouse !== "all") params.set("warehouseId", pendingWarehouse);
    if (pendingChannel && pendingChannel !== "all") params.set("channel", pendingChannel);
    if (pendingDateFrom) params.set("dateFrom", pendingDateFrom);
    if (pendingDateTo) params.set("dateTo", pendingDateTo);

    fetch(`/api/packing-scan?${params}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Packing list ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        setPendingOrders(Array.isArray(data.orders) ? data.orders : []);
        setPendingTotal(typeof data.total === "number" ? data.total : 0);
        setPendingTotalPages(typeof data.totalPages === "number" ? data.totalPages : 1);
        setPendingError(false);
        setPendingLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setPendingError(true);
        setPendingLoading(false);
      });
    return () => { active = false; };
  }, [showPending, pendingPage, pendingSearch, pendingWarehouse, pendingChannel, pendingDateFrom, pendingDateTo]);

  const liveStatus = useLiveStatus(
    !showPending
      ? ""
      : pendingLoading
        ? "Memuat data…"
        : pendingError
          ? ""
          : `${pendingTotal} order ditemukan`
  );

  const syncMengantar = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const res = await fetch("/api/mengantar/sync", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(
          withRecovery(asErrorText(data?.error, "Sinkron gagal"), "Periksa koneksi lalu coba sinkron lagi."),
          errorToastOptions,
        );
        return;
      }
      toast.success(`Sinkron Mengantar selesai — ${data.upserted} baru, ${data.deleted} dihapus, ${data.fetched} total`);
      void fetchStats();
      if (showPending) void fetchPending();
    } catch {
      toast.error("Server tidak terjangkau. Periksa koneksi lalu coba sinkron lagi.", errorToastOptions);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [fetchStats, showPending, fetchPending]);

  const cancelOrder = useCallback(async (id: string, resi: string) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    try {
      const res = await fetch(`/api/outbound-orders/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(
          withRecovery(asErrorText(data?.error, "Resi gagal dihapus"), "Periksa koneksi lalu coba hapus lagi."),
          errorToastOptions,
        );
        return;
      }
      toast.success(`Resi ${resi} dihapus`);
      void fetchPending();
      void fetchStats();
    } catch {
      toast.error("Server tidak terjangkau. Periksa koneksi lalu coba hapus lagi.", errorToastOptions);
    } finally {
      deletingRef.current = false;
    }
  }, [fetchPending, fetchStats]);

  const reportScanError = useCallback((value: unknown) => {
    const raw = asErrorText(value, "Scan gagal");
    const alreadyScanned = raw.toLowerCase().includes("sudah di-scan");
    const message = withRecovery(
      raw,
      alreadyScanned ? "Lanjut ke resi berikutnya." : "Periksa nomor resi lalu scan ulang.",
    );
    setLastSuccess(null);
    setLastError(message);
    if (soundOn) playScanErrorSound();
    if (alreadyScanned) toast.warning(message);
    else toast.error(message, errorToastOptions);
  }, [soundOn]);

  const processScan = useCallback(async (resi: string) => {
    if (scanningRef.current || !resi) return;
    scanningRef.current = true;
    setScanning(true);
    setLastError(null);

    try {
      const res = await fetch("/api/packing-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resi, packedByName: accountName || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.order) {
        reportScanError(data?.error ?? `Scan gagal (${res.status})`);
        return;
      }
      setLastError(null);
      setLastSuccess({
        title: "Ter-scan",
        resi: data.order.resi,
        channel: data.order.channel,
        warehouse: data.order.warehouse,
        items: data.order.items,
      });
      if (soundOn) playScanSuccessSound();
      toast.success(`Resi ${resi} ter-scan`);
      void fetchStats();
      if (showPending) void fetchPending();

      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setLastSuccess(null), 6000);
    } catch {
      const message = "Server tidak terjangkau. Periksa koneksi lalu scan ulang.";
      setLastSuccess(null);
      setLastError(message);
      if (soundOn) playScanErrorSound();
      toast.error(message, errorToastOptions);
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }, [accountName, soundOn, fetchStats, showPending, fetchPending, reportScanError]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualResi.trim();
    if (!cleaned) {
      setResiHint("Masukkan nomor resi sebelum menekan Scan.");
      return;
    }
    setResiHint(null);
    void processScan(cleaned);
    setManualResi("");
  };

  if (showPending) {
    return (
      <>
        <div className="sr-only" aria-live="polite" aria-atomic="true">{liveStatus}</div>
        <PendingPackingView
          orders={pendingOrders}
          total={pendingTotal}
          page={pendingPage}
          totalPages={pendingTotalPages}
          loading={pendingLoading}
          error={pendingError}
          search={pendingSearch}
          warehouse={pendingWarehouse}
          channel={pendingChannel}
          dateFrom={pendingDateFrom}
          dateTo={pendingDateTo}
          warehouses={warehouses}
          canUpload={canUpload}
          canDelete={canDeleteResi}
          canOpenProduct={canOpenProduct}
          onBack={() => setShowPending(false)}
          onRetry={() => void fetchPending()}
          onSearchChange={(v) => { setPendingSearch(v); setPendingPage(1); }}
          onWarehouseChange={(v) => { setPendingWarehouse(v); setPendingPage(1); }}
          onChannelChange={(v) => { setPendingChannel(v); setPendingPage(1); }}
          onDateFromChange={(v) => { setPendingDateFrom(v); setPendingPage(1); }}
          onDateToChange={(v) => { setPendingDateTo(v); setPendingPage(1); }}
          onPageChange={setPendingPage}
          onClearFilters={() => {
            setPendingSearch(""); setPendingWarehouse(""); setPendingChannel("");
            setPendingDateFrom(""); setPendingDateTo(""); setPendingPage(1);
          }}
          onDeleteOrder={(id, resi) => { void cancelOrder(id, resi); }}
        />
      </>
    );
  }

  return (
    <div className="space-y-2.5 max-w-2xl mx-auto">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight leading-tight">Scan Packing</h1>
          {accountName && (
            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground truncate">
              <UserCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{accountName}</span>
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-8 p-0"
            aria-label={soundOn ? "Matikan suara scan" : "Nyalakan suara scan"}
            title={soundOn ? "Suara aktif" : "Suara mati"}
            onClick={() => setSoundOn((prev) => !prev)}
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5 text-muted-foreground" />}
          </Button>
          <SyncMengantarButton syncing={syncing} onConfirm={() => { void syncMengantar(); }} />
        </div>
      </div>

      {/* Ringkasan antrian & progres hari ini */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            setPendingError(false);
            setPendingLoading(true);
            setShowPending(true);
          }}
          className="w-full rounded-xl bg-transparent p-0 text-left"
        >
          <Card className="rounded-xl border border-border/60 cursor-pointer hover:border-primary/50">
            <CardContent className="py-2 px-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-muted-foreground">Belum di-scan</p>
                <p className="text-[20px] font-semibold tabular-nums leading-tight">{stats?.pending ?? 0}</p>
              </div>
              <Package className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
            </CardContent>
          </Card>
        </button>
        <Card className="rounded-xl border border-border/60">
          <CardContent className="py-2 px-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">Scan hari ini</p>
              <p className="text-[20px] font-semibold tabular-nums leading-tight">{stats?.scannedToday ?? 0}</p>
            </div>
            <CheckCircle className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
          </CardContent>
        </Card>
      </div>

      {/* Mode segmented control */}
      <div className="flex gap-0.5 bg-muted/80 rounded-lg p-0.5 w-fit">
        <button
          type="button"
          aria-pressed={mode === "camera"}
          onClick={() => setMode("camera")}
          className={`inline-flex items-center rounded-md px-3 py-1 text-[11px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
            mode === "camera" ? "bg-card font-semibold text-foreground shadow-sm" : "font-medium text-muted-foreground"
          }`}
        >
          <Camera className="mr-1 h-3 w-3" />
          Kamera
        </button>
        <button
          type="button"
          aria-pressed={mode === "manual"}
          onClick={() => setMode("manual")}
          className={`inline-flex items-center rounded-md px-3 py-1 text-[11px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
            mode === "manual" ? "bg-card font-semibold text-foreground shadow-sm" : "font-medium text-muted-foreground"
          }`}
        >
          <Keyboard className="mr-1 h-3 w-3" />
          Ketik Manual
        </button>
      </div>

      {/* Scanner */}
      {mode === "camera" ? (
        <BarcodeScanner onScan={processScan} enabled={!scanning} />
      ) : (
        <form onSubmit={handleManualSubmit} className="space-y-1.5">
          <div className="flex gap-2">
            <Input
              aria-label="Nomor resi"
              placeholder="Ketik atau paste nomor resi…"
              value={manualResi}
              onChange={(e) => { setManualResi(e.target.value); if (resiHint) setResiHint(null); }}
              className="flex-1 h-12 text-lg font-mono"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="characters"
              autoFocus
              aria-invalid={resiHint ? true : undefined}
              aria-describedby={resiHint ? "resi-required" : undefined}
            />
            <Button
              type="submit"
              aria-disabled={scanning || undefined}
              aria-busy={scanning || undefined}
              className="h-12 px-6 aria-disabled:opacity-60"
            >
              {scanning && <Loader2 className="mr-1 h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
              {scanning ? "Memproses…" : "Scan"}
            </Button>
          </div>
          {resiHint && (
            <p id="resi-required" role="alert" className="text-[12px] text-danger">{resiHint}</p>
          )}
        </form>
      )}

      {/* Feedback hasil scan terakhir / error tepat di bawah area scan */}
      <ScanFeedbackCard success={lastSuccess} error={lastError} />
    </div>
  );
}
