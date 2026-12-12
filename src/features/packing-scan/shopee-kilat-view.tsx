"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  Zap, Package, Clock, CheckCircle, Camera, Keyboard, Loader2, Volume2, VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { errorToastOptions } from "@/components/ui/sonner";
import { effectiveFeatures } from "@/lib/features";
import { isWarehouseScopedRole } from "@/lib/roles";
import { SHOPEE_KILAT_AGING_WARNING_DAYS } from "@/lib/shopee-kilat";
import { ScanFeedbackCard, type ScanSuccessData } from "./scan-feedback-card";
import { ScanSoundBanner } from "./scan-sound-banner";
import { playScanErrorSound, playScanSuccessSound, unlockScanAudio } from "./scan-sound";
import { useScanSound } from "./use-scan-sound";
import { ShopeeKilatParcelList, type KilatParcelRow } from "./shopee-kilat-list";

const BarcodeScanner = dynamic(
  () => import("@/components/packing/barcode-scanner").then((m) => m.BarcodeScanner),
  { ssr: false, loading: () => <div className="bg-black rounded-lg min-h-[200px] flex items-center justify-center text-white/60 text-sm">Memuat scanner…</div> },
);

interface KilatStats {
  pendingSend: number;
  inConsignment: number;
  agingWarning: number;
  sold: number;
  returned: number;
}

export function ShopeeKilatView() {
  const { data: session } = useSession();
  const accountName = session?.user?.name?.trim() || "";
  const isScoped = isWarehouseScopedRole(session?.user);
  const canUpload = effectiveFeatures(session?.user, session?.user?.allowedFeatures).includes("upload");

  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualResi, setManualResi] = useState("");
  const { soundOn, showAudioBanner, toggleSound, activateAudio } = useScanSound();
  const [scanning, setScanning] = useState(false);
  const scanningRef = useRef(false);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [lastSuccess, setLastSuccess] = useState<ScanSuccessData | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [fromWarehouseId, setFromWarehouseId] = useState("");

  const [statusTab, setStatusTab] = useState<string>("IN_CONSIGNMENT");
  const [search, setSearch] = useState("");
  const [parcels, setParcels] = useState<KilatParcelRow[]>([]);
  const [stats, setStats] = useState<KilatStats>({
    pendingSend: 0,
    inConsignment: 0,
    agingWarning: 0,
    sold: 0,
    returned: 0,
  });
  const [loadingList, setLoadingList] = useState(true);

  const fetchList = useCallback(async () => {
    setLoadingList(true);
    try {
      const params = new URLSearchParams({ status: statusTab, limit: "50" });
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/packing-scan/shopee-kilat?${params}`);
      if (!res.ok) return;
      const data = await res.json();
      setParcels(Array.isArray(data.parcels) ? data.parcels : []);
      if (data.stats) setStats(data.stats);
      if (Array.isArray(data.warehouses)) {
        setWarehouses(data.warehouses);
        setFromWarehouseId((cur) => {
          if (cur && data.warehouses.some((w: { id: string }) => w.id === cur)) return cur;
          return data.warehouses[0]?.id ?? "";
        });
      }
    } finally {
      setLoadingList(false);
    }
  }, [statusTab, search]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ status: statusTab, limit: "50" });
    if (search.trim()) params.set("search", search.trim());
    fetch(`/api/packing-scan/shopee-kilat?${params}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setParcels(Array.isArray(data.parcels) ? data.parcels : []);
        if (data.stats) setStats(data.stats);
        if (Array.isArray(data.warehouses)) {
          setWarehouses(data.warehouses);
          setFromWarehouseId((cur) => {
            if (cur && data.warehouses.some((w: { id: string }) => w.id === cur)) return cur;
            return data.warehouses[0]?.id ?? "";
          });
        }
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [statusTab, search]);

  useEffect(() => () => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
  }, []);

  const processScanSend = useCallback(async (resi: string) => {
    if (scanningRef.current || !resi.trim()) return;
    scanningRef.current = true;
    setScanning(true);
    setLastError(null);

    try {
      const res = await fetch("/api/packing-scan/shopee-kilat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resi: resi.trim(),
          fromWarehouseId: isScoped ? undefined : fromWarehouseId || undefined,
          packedByName: accountName || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.parcel) {
        const msg = data?.error ?? `Scan gagal (${res.status})`;
        setLastSuccess(null);
        setLastError(msg);
        if (soundOn) playScanErrorSound();
        toast.error(msg, errorToastOptions);
        return;
      }

      setLastSuccess({
        title: "Dikirim ke Shopee Kilat",
        resi: data.parcel.resi,
        channel: "shopee_kilat",
        warehouse: `${data.parcel.warehouseName} → Shopee Kilat`,
        items: data.parcel.items,
      });
      if (soundOn) playScanSuccessSound();
      toast.success(`Resi ${data.parcel.resi} pindah ke Shopee Kilat`);
      void fetchList();
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setLastSuccess(null), 6000);
    } catch {
      const msg = "Server tidak terjangkau. Coba scan ulang.";
      setLastSuccess(null);
      setLastError(msg);
      if (soundOn) playScanErrorSound();
      toast.error(msg, errorToastOptions);
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }, [accountName, fetchList, fromWarehouseId, isScoped, soundOn]);

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualResi.trim()) return;
    if (soundOn) void unlockScanAudio();
    void processScanSend(manualResi.trim());
    setManualResi("");
  }

  return (
    <div className="space-y-3 max-w-4xl mx-auto">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="text-[20px] font-semibold tracking-tight flex items-center gap-1.5">
          <Zap className="h-5 w-5 text-primary" />
          Kirim Shopee Kilat
        </h1>
        <div className="flex items-center gap-1.5">
          {canUpload && (
            <Link
              href="/upload"
              className="inline-flex h-8 items-center rounded-md border border-input bg-card px-2.5 text-[11px] font-medium hover:bg-muted"
            >
              Upload PDF Resi
            </Link>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-8 p-0"
            aria-pressed={soundOn}
            aria-label={soundOn ? "Matikan suara scan" : "Nyalakan suara scan"}
            onClick={toggleSound}
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5 text-muted-foreground" />}
          </Button>
        </div>
      </div>

      {showAudioBanner && <ScanSoundBanner onActivate={activateAudio} />}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Card className="rounded-xl border border-border/60">
          <CardContent className="py-2 px-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Antrian kirim</p>
              <p className="text-[20px] font-semibold tabular-nums leading-tight">{stats.pendingSend}</p>
            </div>
            <Package className="h-4 w-4 text-primary shrink-0" />
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-border/60">
          <CardContent className="py-2 px-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Di Shopee Kilat</p>
              <p className="text-[20px] font-semibold tabular-nums leading-tight">{stats.inConsignment}</p>
            </div>
            <Zap className="h-4 w-4 text-info shrink-0" />
          </CardContent>
        </Card>
        <Card className={`rounded-xl border ${stats.agingWarning > 0 ? "border-warning-border bg-warning-muted/30" : "border-border/60"}`}>
          <CardContent className="py-2 px-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Umur ≥ {SHOPEE_KILAT_AGING_WARNING_DAYS} hari</p>
              <p className={`text-[20px] font-semibold tabular-nums leading-tight ${stats.agingWarning > 0 ? "text-warning" : ""}`}>
                {stats.agingWarning}
              </p>
            </div>
            <Clock className="h-4 w-4 text-warning shrink-0" />
          </CardContent>
        </Card>
        <Card className="rounded-xl border border-border/60">
          <CardContent className="py-2 px-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Terjual</p>
              <p className="text-[20px] font-semibold tabular-nums leading-tight">{stats.sold}</p>
            </div>
            <CheckCircle className="h-4 w-4 text-success shrink-0" />
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-xl border border-border/60">
        <CardContent className="py-3 px-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">Gudang pengirim:</span>
              {isScoped || warehouses.length <= 1 ? (
                <Badge variant="secondary">{warehouses[0]?.name ?? "Belum diatur"}</Badge>
              ) : (
                <Select value={fromWarehouseId} onValueChange={(v) => setFromWarehouseId(v ?? "")}>
                  <SelectTrigger className="h-8 w-44 text-xs">
                    <SelectValue placeholder="Pilih gudang">
                      {(v: string | null) => warehouses.find((w) => w.id === v)?.name ?? "Pilih gudang"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {warehouses.map((w) => (
                      <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="flex gap-0.5 bg-muted/80 rounded-lg p-0.5">
              <button
                type="button"
                aria-pressed={mode === "camera"}
                onClick={() => setMode("camera")}
                className={`px-3 py-1 text-[11px] rounded-md inline-flex items-center ${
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
                className={`px-3 py-1 text-[11px] rounded-md inline-flex items-center ${
                  mode === "manual" ? "bg-card font-semibold text-foreground shadow-sm" : "font-medium text-muted-foreground"
                }`}
              >
                <Keyboard className="mr-1 h-3 w-3" />
                Ketik Manual
              </button>
            </div>
          </div>

          {mode === "camera" ? (
            <BarcodeScanner onScan={(r) => { void processScanSend(r); }} enabled={!scanning} />
          ) : (
            <form onSubmit={handleManualSubmit} className="flex gap-2">
              <Input
                aria-label="Nomor resi Shopee Kilat"
                placeholder="Scan atau ketik nomor resi SPXID..."
                value={manualResi}
                onChange={(e) => setManualResi(e.target.value)}
                className="flex-1 h-11 font-mono"
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="characters"
                autoFocus
              />
              <Button type="submit" disabled={scanning || !manualResi.trim()} className="h-11 px-5">
                {scanning && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                Kirim
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <ScanFeedbackCard success={lastSuccess} error={lastError} />

      <ShopeeKilatParcelList
        statusTab={statusTab}
        onStatusTabChange={setStatusTab}
        search={search}
        onSearchChange={setSearch}
        loading={loadingList}
        parcels={parcels}
        onRefresh={() => { void fetchList(); }}
      />
    </div>
  );
}
