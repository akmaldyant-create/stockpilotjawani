"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  ScanBarcode, Package, CheckCircle, AlertCircle, Search,
  ChevronLeft, ChevronRight, Keyboard, Camera, UserCircle2, Trash2, Replace, RefreshCw, History, Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { errorToastOptions } from "@/components/ui/sonner";
import { effectiveFeatures } from "@/lib/features";
import { FilterEmptyState, NextStepEmptyState } from "@/components/list-empty-state";
import { useLiveStatus } from "@/lib/live-status";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

function asErrorText(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function withRecovery(message: string, recovery: string) {
  if (/periksa|coba lagi|lalu |ulangi|muat ulang|lanjut ke/i.test(message)) return message;
  const base = /[.!?…]$/.test(message) ? message : `${message}.`;
  return `${base} ${recovery}`;
}

function DeleteResiButton({ resi, onConfirm }: { resi: string; onConfirm: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0 text-danger hover:text-danger hover:bg-danger-muted"
            aria-label={`Hapus resi ${resi}`}
            title="Hapus resi"
          />
        }
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </AlertDialogTrigger>
      <AlertDialogContent initialFocus={() => cancelRef.current}>
        <AlertDialogHeader>
          <AlertDialogTitle>Hapus resi {resi}?</AlertDialogTitle>
          <AlertDialogDescription>Resi ini dihapus permanen dari antrian.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef}>Batal</AlertDialogCancel>
          <AlertDialogAction
            className="bg-danger-solid text-white hover:bg-danger-solid/85"
            onClick={onConfirm}
          >
            Hapus resi
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function SyncMengantarButton({ syncing, onConfirm }: { syncing: boolean; onConfirm: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next && syncing) return;
        setOpen(next);
      }}
    >
      <AlertDialogTrigger
        render={
          <Button
            type="button"
            size="sm"
            className="h-8 px-2.5 text-[11px] aria-disabled:opacity-60"
            aria-disabled={syncing || undefined}
            aria-busy={syncing || undefined}
          />
        }
      >
        {syncing ? (
          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
        )}
        {syncing ? "Memproses…" : "Sinkron"}
      </AlertDialogTrigger>
      <AlertDialogContent initialFocus={() => cancelRef.current}>
        <AlertDialogHeader>
          <AlertDialogTitle>Sinkron dari Mengantar?</AlertDialogTitle>
          <AlertDialogDescription>
            Data pending pickup 30 hari terakhir diambil dari Mengantar. Resi yang tidak ada di Mengantar dihapus dari antrian.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef}>Batal</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Sinkron sekarang</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function PackingMessageRow({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <>
      <TableRow className="md:hidden">
        <TableCell colSpan={3} className={className}>{children}</TableCell>
      </TableRow>
      <TableRow className="hidden md:table-row">
        <TableCell colSpan={6} className={className}>{children}</TableCell>
      </TableRow>
    </>
  );
}

const BarcodeScanner = dynamic(
  () => import("@/components/packing/barcode-scanner").then((m) => m.BarcodeScanner),
  { ssr: false, loading: () => <div className="bg-black rounded-lg min-h-[200px] flex items-center justify-center text-white/60 text-sm">Memuat scanner…</div> }
);

const CHANNEL_LABELS: Record<string, string> = {
  all: "Semua channel",
  mengantar: "Mengantar",
  shopee: "Shopee",
  tiktok: "TikTok",
  scalev: "Scalev",
};

interface ScanResult {
  resi: string;
  channel: string;
  warehouse: string;
  scannedAt: string;
  items: { sku: string; name: string; quantity: number }[];
}

interface PreviewItem {
  id: string;
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  newProductId?: string; // if swap selected
  newSku?: string;
  newName?: string;
}

interface PreviewOrder {
  id: string;
  resi: string;
  channel: string;
  warehouse: string;
  items: PreviewItem[];
}

interface ProductSearchResult {
  id: string;
  sku: string;
  name: string;
}

interface PendingOrder {
  id: string;
  resi: string;
  channel: string;
  orderDate: string;
  rawItemName: string | null;
  warehouse: { name: string } | null;
  items: { quantity: number; product: { id: string; sku: string; name: string } }[];
}

interface Stats {
  pending: number;
  scannedToday: number;
  warehouseStats: { name: string; pending: number; scanned: number }[];
}

export default function PackingScanPage() {
  const { data: session } = useSession();
  const canUpload = effectiveFeatures(session?.user?.role, session?.user?.allowedFeatures).includes("upload");
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualResi, setManualResi] = useState("");
  const [resiHint, setResiHint] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const scanningRef = useRef(false);
  const confirmingRef = useRef(false);
  const syncingRef = useRef(false);
  const deletingRef = useRef(false);
  const [preview, setPreview] = useState<PreviewOrder | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [lastResult, setLastResult] = useState<ScanResult | null>(null);
  const [lastResultKind, setLastResultKind] = useState<"scan" | "pack">("scan");
  const [lastError, setLastError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);

  // Swap product state: which itemId is being edited + search
  const [swapItemId, setSwapItemId] = useState<string | null>(null);
  const [swapSearch, setSwapSearch] = useState("");
  const [swapResults, setSwapResults] = useState<ProductSearchResult[]>([]);
  const [swapLoading, setSwapLoading] = useState(false);

  // Packer selection
  const [packers, setPackers] = useState<{ id: string; name: string }[]>([]);
  const [packerName, setPackerName] = useState<string>("");
  const [swapMode, setSwapMode] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    fetch("/api/packers").then(r => r.json()).then(d => { if (Array.isArray(d)) setPackers(d); }).catch(() => {});
    const saved = typeof window !== "undefined" ? localStorage.getItem("stockpilot.packerName") : null;
    if (saved) setPackerName(saved);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined" && packerName) {
      localStorage.setItem("stockpilot.packerName", packerName);
    }
  }, [packerName]);

  // Pending list state
  const [showPending, setShowPending] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<PendingOrder[]>([]);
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

  useEffect(() => { fetchStats(); }, [fetchStats]);
  useEffect(() => {
    fetch("/api/warehouses").then(r => r.json()).then(d => {
      if (!Array.isArray(d)) return;
      setWarehouses(d);
      // Staff scoped ke 1 warehouse → auto-set packer "Packer {nama gudang}"
      // selama belum ada packer tersimpan di localStorage.
      if (d.length === 1) {
        const saved = typeof window !== "undefined" ? localStorage.getItem("stockpilot.packerName") : null;
        if (!saved) setPackerName(`Packer ${d[0].name}`);
      }
    }).catch(() => {});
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
    if (showPending) fetchPending();
  }, [showPending, fetchPending]);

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
      fetchStats();
      if (showPending) fetchPending();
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
      fetchPending();
      fetchStats();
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
    setLastError(message);
    if (alreadyScanned) toast.warning(message);
    else toast.error(message, errorToastOptions);
  }, []);

  const processScan = useCallback(async (resi: string) => {
    if (scanningRef.current || !resi) return;
    if (!packerName) {
      const message = "Nama kang packing belum dipilih. Pilih nama di atas lalu scan ulang.";
      setLastError(message);
      toast.error(message, errorToastOptions);
      return;
    }
    if (preview) return; // sedang ada preview, konfirmasi dulu
    scanningRef.current = true;
    setScanning(true);
    setLastError(null);

    try {
      if (swapMode) {
        // Mode ganti produk: lookup dulu, tampilkan preview + picker
        const res = await fetch(`/api/packing-scan/lookup?resi=${encodeURIComponent(resi)}`);
        const data = await res.json();
        if (!res.ok) {
          reportScanError(data.error);
          return;
        }
        setPreview(data);
        setLastResult(null);
        // Auto-buka picker untuk item pertama
        if (data.items?.length > 0) {
          setSwapItemId(data.items[0].id);
          setSwapSearch("");
          setSwapResults([]);
        }
      } else {
        // Mode normal: scan langsung commit
        const res = await fetch("/api/packing-scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ resi, packedByName: packerName }),
        });
        const data = await res.json();
        if (!res.ok) {
          reportScanError(data.error);
          return;
        }
        setLastResult(data.order);
        setLastResultKind("scan");
        setLastError(null);
        toast.success(`Resi ${resi} ter-scan`);
        fetchStats();
        if (showPending) fetchPending();
        setTimeout(() => setLastResult(null), 5000);
      }
    } catch {
      const message = "Server tidak terjangkau. Periksa koneksi lalu scan ulang.";
      setLastError(message);
      toast.error(message, errorToastOptions);
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }, [packerName, preview, swapMode, fetchStats, showPending, fetchPending, reportScanError]);

  const confirmPacking = useCallback(async () => {
    if (!preview || confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    try {
      const swaps = preview.items
        .filter((i) => i.newProductId)
        .map((i) => ({ itemId: i.id, newProductId: i.newProductId! }));
      const res = await fetch("/api/packing-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resi: preview.resi, packedByName: packerName, swaps }),
      });
      const data = await res.json();
      if (!res.ok) {
        const message = withRecovery(
          asErrorText(data?.error, "Konfirmasi packing gagal"),
          "Periksa koneksi lalu konfirmasi ulang.",
        );
        setLastError(message);
        toast.error(message, errorToastOptions);
        return;
      }
      setLastResult(data.order);
      setLastResultKind("pack");
      setLastError(null);
      setPreview(null);
      toast.success(`Resi ${preview.resi} sudah di-pack`);
      fetchStats();
      if (showPending) fetchPending();
      setTimeout(() => setLastResult(null), 5000);
    } catch {
      const message = "Server tidak terjangkau. Periksa koneksi lalu konfirmasi ulang.";
      setLastError(message);
      toast.error(message, errorToastOptions);
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }, [preview, packerName, fetchStats, showPending, fetchPending]);

  const cancelPreview = useCallback(() => {
    setPreview(null);
    setSwapItemId(null);
    setSwapSearch("");
    setSwapResults([]);
  }, []);

  const openSwap = useCallback((itemId: string) => {
    setSwapItemId(itemId);
    setSwapSearch("");
    setSwapResults([]);
  }, []);

  const searchProducts = useCallback(async (q: string) => {
    if (!q.trim()) { setSwapResults([]); return; }
    setSwapLoading(true);
    try {
      const res = await fetch(`/api/products?search=${encodeURIComponent(q)}&limit=10`);
      const data = await res.json();
      const rows: ProductSearchResult[] = (data.products ?? data ?? []).map((p: { id: string; sku: string; name: string }) => ({
        id: p.id, sku: p.sku, name: p.name,
      }));
      setSwapResults(rows);
    } catch {
      setSwapResults([]);
    }
    setSwapLoading(false);
  }, []);

  useEffect(() => {
    if (swapItemId === null) return;
    const t = setTimeout(() => searchProducts(swapSearch), 300);
    return () => clearTimeout(t);
  }, [swapSearch, swapItemId, searchProducts]);

  const applySwap = useCallback((product: ProductSearchResult) => {
    if (!preview || !swapItemId) return;
    setPreview({
      ...preview,
      items: preview.items.map((i) =>
        i.id === swapItemId
          ? { ...i, newProductId: product.id, newSku: product.sku, newName: product.name }
          : i
      ),
    });
    setSwapItemId(null);
    setSwapSearch("");
    setSwapResults([]);
  }, [preview, swapItemId]);

  const clearSwap = useCallback((itemId: string) => {
    if (!preview) return;
    setPreview({
      ...preview,
      items: preview.items.map((i) =>
        i.id === itemId ? { ...i, newProductId: undefined, newSku: undefined, newName: undefined } : i
      ),
    });
  }, [preview]);

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (scanningRef.current || preview) return;
    const resi = manualResi.trim();
    if (!resi) {
      setResiHint("Isi nomor resi dulu");
      return;
    }
    setResiHint(null);
    processScan(resi);
    setManualResi("");
  }

  const channelColor = (ch: string) => {
    if (ch === "scalev") return "bg-primary/10 text-primary";
    if (ch === "shopee") return "bg-orange-muted text-orange";
    return "bg-violet-muted text-violet";
  };

  const pendingQuery = pendingSearch.trim();
  const pendingFiltered =
    pendingQuery.length > 0 ||
    (pendingChannel !== "" && pendingChannel !== "all") ||
    (pendingWarehouse !== "" && pendingWarehouse !== "all") ||
    pendingDateFrom !== "" ||
    pendingDateTo !== "";

  function clearPendingFilters() {
    setPendingSearch("");
    setPendingChannel("");
    setPendingWarehouse("");
    setPendingDateFrom("");
    setPendingDateTo("");
    setPendingPage(1);
  }

  const liveRegion = (
    <div role="status" className="sr-only">{liveStatus}</div>
  );

  if (showPending) {
    return (
      <div className="min-w-0 max-w-full space-y-3">
        {liveRegion}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[22px] font-extrabold tracking-tight">Antrian Packing</h1>
            {pendingError ? (
              <div className="mt-1 flex flex-wrap items-center gap-2" role="alert">
                <p className="text-[12px] text-danger">Antrian belum bisa dimuat. Periksa koneksi lalu tekan Coba lagi.</p>
                <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" onClick={() => void fetchPending()}>
                  Coba lagi
                </Button>
              </div>
            ) : (
              <p className="text-[12px] text-muted-foreground tabular-nums">{pendingTotal} order menunggu scan</p>
            )}
          </div>
          <Button variant="outline" size="sm" className="h-8 px-2.5 text-[11px]" onClick={() => setShowPending(false)}>
            <ScanBarcode className="mr-1 h-3.5 w-3.5" />
            Kembali
          </Button>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap gap-2">
          <div className="relative flex-1 min-w-[140px] max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
            <Input
              aria-label="Cari resi"
              placeholder="Cari resi…"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="characters"
              value={pendingSearch}
              onChange={(e) => { setPendingSearch(e.target.value); setPendingPage(1); }}
              className="pl-7 h-8 md:text-[12px] rounded-lg"
            />
          </div>
          <Select value={pendingChannel} onValueChange={(v) => { setPendingChannel(v ?? ""); setPendingPage(1); }}>
            <SelectTrigger className="w-[120px] h-8 text-base md:text-[12px]">
              <SelectValue placeholder="Channel">
                {(v: string | null) => CHANNEL_LABELS[v ?? ""] ?? "Channel"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua channel</SelectItem>
              <SelectItem value="mengantar">Mengantar</SelectItem>
              <SelectItem value="shopee">Shopee</SelectItem>
              <SelectItem value="tiktok">TikTok</SelectItem>
              <SelectItem value="scalev">Scalev</SelectItem>
            </SelectContent>
          </Select>
          <Select value={pendingWarehouse} onValueChange={(v) => { setPendingWarehouse(v ?? ""); setPendingPage(1); }}>
            <SelectTrigger className="h-8 max-w-full shrink-0 text-base md:text-[12px]">
              <SelectValue placeholder="Gudang">
                {(v: string | null) =>
                  !v || v === "all" ? "Semua gudang" : warehouses.find((w) => w.id === v)?.name ?? "Gudang"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua gudang</SelectItem>
              {warehouses.map((wh) => (
                <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            type="date"
            aria-label="Dari tanggal"
            value={pendingDateFrom}
            onChange={(e) => { setPendingDateFrom(e.target.value); setPendingPage(1); }}
            className="h-8 w-[130px] max-w-full rounded-lg md:text-[12px]"
          />
          <Input
            type="date"
            aria-label="Sampai tanggal"
            value={pendingDateTo}
            onChange={(e) => { setPendingDateTo(e.target.value); setPendingPage(1); }}
            className="h-8 w-[130px] max-w-full rounded-lg md:text-[12px]"
          />
        </div>

        <Card aria-busy={pendingLoading || undefined} className="min-w-0 overflow-hidden rounded-xl border border-border/60 py-0">
          <CardContent className="min-w-0 p-0">
            <Table className="w-full min-w-full max-md:table-fixed [&_th]:h-auto [&_th]:min-h-8 [&_th]:px-2 [&_th]:py-1.5 [&_td]:px-2 [&_td]:py-2">
              <TableHeader>
                <TableRow className="bg-muted hover:bg-muted">
                  <TableHead className="text-[10px] font-bold uppercase tracking-wider">Resi</TableHead>
                  <TableHead className="hidden md:table-cell text-[10px] font-bold uppercase tracking-wider">Channel</TableHead>
                  <TableHead className="hidden md:table-cell text-[10px] font-bold uppercase tracking-wider">Gudang</TableHead>
                  <TableHead className="text-[10px] font-bold uppercase tracking-wider">Produk</TableHead>
                  <TableHead className="hidden md:table-cell text-[10px] font-bold uppercase tracking-wider">Tanggal</TableHead>
                  <TableHead className="w-[40px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pendingLoading ? (
                  <PackingMessageRow className="text-center py-6 text-[12px] text-muted-foreground">Memuat…</PackingMessageRow>
                ) : pendingError ? (
                  <PackingMessageRow className="text-center py-6 text-[12px] text-danger">
                    Antrian belum bisa dimuat. Periksa koneksi lalu tekan Coba lagi.
                  </PackingMessageRow>
                ) : pendingOrders.length === 0 ? (
                  <PackingMessageRow className="py-8 text-center">
                      {pendingFiltered ? (
                        <FilterEmptyState noun="order" query={pendingQuery} onClear={clearPendingFilters} />
                      ) : (
                        <NextStepEmptyState
                          lead="Belum ada order pending."
                          action={canUpload ? "Upload order dulu." : "Tunggu order diunggah."}
                          href={canUpload ? "/upload" : undefined}
                        />
                      )}
                  </PackingMessageRow>
                ) : pendingOrders.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell className="whitespace-normal break-words font-mono text-[11px] md:whitespace-nowrap">
                      <div>{order.resi}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-sans md:hidden">
                        <Badge className={`${channelColor(order.channel)} px-1.5 py-0 h-4 text-[10px]`}>{order.channel}</Badge>
                        <span className="text-[10px] text-muted-foreground">{order.warehouse?.name ?? "Ditentukan saat scan"}</span>
                        <span className="text-[10px] tabular-nums text-muted-foreground">
                          {new Date(order.orderDate).toLocaleDateString("id")}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Badge className={`${channelColor(order.channel)} text-[10px] px-1.5 py-0 h-4`}>{order.channel}</Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-[12px]">{order.warehouse?.name ?? "Ditentukan saat scan"}</TableCell>
                    <TableCell className="whitespace-normal break-words text-[11px] md:whitespace-nowrap">
                      {order.items.map((i, idx) => (
                        <span key={`${order.id}-${i.product.id}`}>
                          {idx > 0 && ", "}
                          <Link href={`/products/${i.product.id}`} className="font-mono text-primary hover:underline">
                            {i.product.sku}
                          </Link>
                          {` (${i.quantity})`}
                        </span>
                      ))}
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-muted-foreground text-[11px] tabular-nums">
                      {new Date(order.orderDate).toLocaleDateString("id")}
                    </TableCell>
                    <TableCell>
                      <DeleteResiButton
                        resi={order.resi}
                        onConfirm={() => { void cancelOrder(order.id, order.resi); }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {pendingTotalPages > 1 && (
          <div className="flex items-center justify-end gap-1.5">
            <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Halaman sebelumnya" disabled={pendingPage <= 1} onClick={() => setPendingPage(pendingPage - 1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="text-[11px] text-muted-foreground tabular-nums">{pendingPage} / {pendingTotalPages}</span>
            <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Halaman berikutnya" disabled={pendingPage >= pendingTotalPages} onClick={() => setPendingPage(pendingPage + 1)}>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 max-w-2xl mx-auto">
      {liveRegion}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight">Scan Packing</h1>
        </div>
        <div className="flex gap-1.5">
          <Link
            href="/packing-scan/riwayat"
            className={buttonVariants({ variant: "outline", size: "sm", className: "h-8 px-2.5 text-[11px]" })}
          >
            <History className="mr-1 h-3.5 w-3.5" />
            Riwayat
          </Link>
          <SyncMengantarButton syncing={syncing} onConfirm={() => { void syncMengantar(); }} />
        </div>
      </div>

      {/* Packer dropdown */}
      <Card className={`rounded-xl ${packerName ? "border-border/60" : "border-warning-border bg-warning-muted/50"}`}>
        <CardContent className="py-2.5 px-3 flex items-center gap-2.5">
          <UserCircle2 className="h-4 w-4 text-muted-foreground shrink-0" />
          <div className="flex-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Kang packing</label>
            <Select value={packerName} onValueChange={(v) => setPackerName(v ?? "")}>
              <SelectTrigger className="mt-0.5 h-8 w-full max-w-full text-base md:text-[12px]">
                <SelectValue placeholder="Pilih nama packer…" />
              </SelectTrigger>
              <SelectContent>
                {packers.map((p) => (
                  <SelectItem key={p.id} value={p.name}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Swap mode toggle */}
      <Card className={`rounded-xl ${swapMode ? "border-info bg-info-muted/50" : "border-border/60"}`}>
        <CardContent className="py-2.5 px-3 flex items-center gap-2.5">
          <Replace className={`h-4 w-4 shrink-0 ${swapMode ? "text-info" : "text-muted-foreground"}`} />
          <div className="flex-1">
            <p id="mode-ganti-produk-label" className="text-[12px] font-medium leading-tight">Mode Ganti Produk</p>
            <p className="text-[10px] text-muted-foreground leading-snug">
              {swapMode ? "Dialog pilih produk baru muncul setelah scan" : "Scan langsung commit"}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-labelledby="mode-ganti-produk-label"
            aria-checked={swapMode}
            onClick={() => setSwapMode(!swapMode)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full outline-none motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${swapMode ? "bg-info" : "bg-neutral-solid"}`}
          >
            <span className={`inline-block h-3.5 w-3.5 rounded-full bg-card motion-safe:transition ${swapMode ? "translate-x-[18px]" : "translate-x-0.5"}`} />
          </button>
        </CardContent>
      </Card>

      {/* Stats */}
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
          <CardContent className="py-3 px-3.5 text-center">
            <Package className="h-4 w-4 mx-auto text-warning mb-0.5" />
            <p className="text-[22px] font-semibold tabular-nums leading-none">{stats?.pending ?? 0}</p>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground mt-1">Belum di-scan</p>
          </CardContent>
        </Card>
        </button>
        <Card className="rounded-xl border border-border/60">
          <CardContent className="py-3 px-3.5 text-center">
            <CheckCircle className="h-4 w-4 mx-auto text-success mb-0.5" />
            <p className="text-[22px] font-semibold tabular-nums leading-none">{stats?.scannedToday ?? 0}</p>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground mt-1">Scan hari ini</p>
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
        <BarcodeScanner onScan={processScan} enabled={!scanning && !preview} />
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
              disabled={!!preview}
              aria-invalid={resiHint ? true : undefined}
              aria-describedby={resiHint ? "resi-required" : undefined}
            />
            <Button
              type="submit"
              aria-disabled={scanning || !!preview || undefined}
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

      {/* Preview (belum commit) */}
      {preview && (
        <Card className="rounded-xl border-info-border bg-info-muted/50">
          <CardContent className="py-3 px-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5">
              <Package className="h-4 w-4 text-info" />
              <span className="font-semibold text-info text-[13px]">Preview — belum catat keluar</span>
              <Badge className={`${channelColor(preview.channel)} text-[10px] px-1.5 py-0 h-4`}>{preview.channel}</Badge>
            </div>
            <div className="text-[12px]">
              <p><span className="text-muted-foreground">Resi:</span> <span className="font-mono">{preview.resi}</span></p>
              <p><span className="text-muted-foreground">Gudang:</span> {preview.warehouse}</p>
            </div>
            <div className="space-y-2">
              {preview.items.map((item) => (
                <div key={item.id} className="rounded-md border bg-card p-2">
                  {item.newProductId ? (
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs">
                        <p className="line-through text-muted-foreground">
                          <span className="font-mono">{item.sku}</span> — {item.name}
                        </p>
                        <p className="font-semibold text-info">
                          <span className="font-mono">{item.newSku}</span> — {item.newName}
                          <span className="ml-1">×{item.quantity}</span>
                        </p>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => clearSwap(item.id)} className="h-7 text-xs">Batal ganti</Button>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs">
                        <p><span className="font-mono text-primary">{item.sku}</span> — {item.name} <span className="font-semibold">×{item.quantity}</span></p>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => openSwap(item.id)} className="h-7 text-xs">Ganti produk</Button>
                    </div>
                  )}
                  {swapItemId === item.id && (
                    <div className="mt-2 border-t pt-2 space-y-2">
                      <Input
                        aria-label="Cari SKU atau nama produk"
                        placeholder="Cari SKU atau nama produk…"
                        value={swapSearch}
                        onChange={(e) => setSwapSearch(e.target.value)}
                        className="h-9 text-sm"
                        autoFocus
                      />
                      <div className="max-h-48 space-y-1 overflow-y-auto overscroll-contain">
                        {swapLoading ? (
                          <p className="text-xs text-muted-foreground py-1">Mencari…</p>
                        ) : swapResults.length === 0 && swapSearch ? (
                          <p className="text-xs text-muted-foreground py-1">Tidak ada hasil</p>
                        ) : swapResults.map((p) => (
                          <button
                            key={p.id}
                            onClick={() => applySwap(p)}
                            className="w-full text-left text-xs p-1.5 rounded hover:bg-info-muted border"
                          >
                            <span className="font-mono text-primary">{p.sku}</span> — {p.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="flex gap-2 pt-2">
              <Button
                onClick={() => { if (!confirming) void confirmPacking(); }}
                aria-disabled={confirming || undefined}
                aria-busy={confirming || undefined}
                className="flex-1 aria-disabled:opacity-60"
              >
                {confirming && <Loader2 className="mr-1 h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                {confirming ? "Memproses…" : "Konfirmasi Packing"}
              </Button>
              <Button
                variant="outline"
                onClick={() => { if (!confirming) cancelPreview(); }}
                aria-disabled={confirming || undefined}
                className="aria-disabled:opacity-60"
              >
                Batal
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Last scan result */}
      {lastResult && (
        <Card className="rounded-xl border-success-border bg-success-muted/50 animate-in fade-in motion-safe:slide-in-from-top-2">
          <CardContent className="py-3 px-3.5">
            <div className="flex items-center gap-1.5 mb-2">
              <CheckCircle className="h-4 w-4 text-success" />
              <span className="font-semibold text-success text-[13px]">{lastResultKind === "pack" ? "Sudah di-pack" : "Ter-scan"}</span>
              <Badge className={`${channelColor(lastResult.channel)} text-[10px] px-1.5 py-0 h-4`}>{lastResult.channel}</Badge>
            </div>
            <div className="text-[12px] space-y-0.5">
              <p><span className="text-muted-foreground">Resi:</span> <span className="font-mono">{lastResult.resi}</span></p>
              <p><span className="text-muted-foreground">Gudang:</span> {lastResult.warehouse}</p>
              <div className="mt-1.5 space-y-0.5">
                {lastResult.items.map((item, i) => (
                  <p key={i} className="text-[11px]">
                    <span className="font-mono text-primary">{item.sku}</span>
                    <span className="mx-1">—</span>
                    <span>{item.name}</span>
                    <span className="ml-1 font-semibold tabular-nums">×{item.quantity}</span>
                  </p>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Last error */}
      {lastError && !lastResult && (
        <Card className="rounded-xl border-danger-border bg-danger-muted/50" role="alert">
          <CardContent className="py-3 px-3.5 flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 text-danger shrink-0" aria-hidden="true" />
            <span className="text-[12px] text-danger">{lastError}</span>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
