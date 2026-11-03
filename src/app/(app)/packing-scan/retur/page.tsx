"use client";

import { useState, useCallback, useEffect } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Undo2, Keyboard, Camera, CheckCircle, AlertCircle, Plus, Trash2, Info, ChevronDown, ChevronUp, RefreshCw, History,
} from "lucide-react";
import { toast } from "sonner";

const BarcodeScanner = dynamic(
  () => import("@/components/packing/barcode-scanner").then((m) => m.BarcodeScanner),
  { ssr: false, loading: () => <div className="bg-black rounded-lg min-h-[200px] flex items-center justify-center text-white/60 text-sm">Memuat scanner...</div> }
);

interface ReturnItem {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  originalQty: number;
}

interface ReturnPreview {
  resi: string;
  channel: string;
  warehouseId: string;
  warehouse: string;
  items: ReturnItem[];
  source: "pending_return" | "outbound" | "manual";
}

interface ProductSearchResult {
  id: string;
  sku: string;
  name: string;
}

const CHANNEL_LABELS: Record<string, string> = {
  mengantar: "Mengantar",
  shopee: "Shopee",
  tiktok: "TikTok",
  scalev: "Scalev",
};

// Sedikit di atas maxDuration route sync (300s) supaya respons server sempat kembali.
const RTS_SYNC_TIMEOUT_MS = 310_000;

export default function ReturScanPage() {
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualResi, setManualResi] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<ReturnPreview | null>(null);
  const [condition, setCondition] = useState<"GOOD" | "DAMAGED" | "DIFFERENT">("GOOD");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  // Items yang diinput manual saat kondisi = DIFFERENT (barang yang balik beda dari resi)
  const [differentItems, setDifferentItems] = useState<ReturnItem[]>([]);

  // Dropdown data
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);

  // Product search (manual mode atau kondisi DIFFERENT)
  const [productSearch, setProductSearch] = useState("");
  const [productResults, setProductResults] = useState<ProductSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  const canEditItems = preview?.source === "manual" || condition === "DIFFERENT";
  const displayedItems = condition === "DIFFERENT" ? differentItems : (preview?.items ?? []);
  const isLookupSource = preview?.source === "pending_return" || preview?.source === "outbound";

  useEffect(() => {
    fetch("/api/warehouses").then(r => r.json()).then(d => { if (Array.isArray(d)) setWarehouses(d); }).catch(() => {});
  }, []);

  const lookupResi = useCallback(async (resi: string) => {
    if (loading || !resi) return;
    if (preview) return;
    setLoading(true);
    setLastError(null);
    try {
      const res = await fetch(`/api/returns/lookup?resi=${encodeURIComponent(resi)}`);
      const data = await res.json();
      if (res.ok) {
        const source: ReturnPreview["source"] = data.source === "pending_return" ? "pending_return" : "outbound";
        setPreview({
          resi: data.resi,
          channel: data.channel,
          warehouseId: data.warehouseId,
          warehouse: data.warehouse,
          source,
          items: data.items.map((i: { productId: string; sku: string; name: string; quantity: number }) => ({
            ...i,
            originalQty: i.quantity,
          })),
        });
      } else if (res.status === 409) {
        // Konflik: resi sudah pernah di-scan retur sebelumnya — jangan auto-fallback ke manual
        toast.error(data.error ?? "Resi tidak bisa diproses");
      } else {
        // Fallback ke manual entry — resi tidak ada di DB atau belum di-scan
        const defaultWh = warehouses[0]?.id ?? "";
        setPreview({
          resi,
          channel: "shopee",
          warehouseId: defaultWh,
          warehouse: warehouses[0]?.name ?? "",
          source: "manual",
          items: [],
        });
        toast.info(data.error ?? "Resi tidak terdata, isi manual");
      }
    } catch {
      toast.error("Gagal menghubungi server");
    }
    setLoading(false);
  }, [loading, preview, warehouses]);

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (manualResi.trim()) {
      lookupResi(manualResi.trim());
      setManualResi("");
    }
  }

  const searchProducts = useCallback(async (q: string) => {
    if (!q.trim()) { setProductResults([]); return; }
    setSearchLoading(true);
    try {
      const res = await fetch(`/api/products?search=${encodeURIComponent(q)}&limit=10`);
      if (!res.ok) {
        setProductResults([]);
        if (res.status === 403) toast.error("Akun ini tidak punya akses cari produk. Hubungi admin.");
        else toast.error(`Gagal cari produk (${res.status})`);
        return;
      }
      const data = await res.json();
      const rows: ProductSearchResult[] = (data.products ?? []).map((p: { id: string; sku: string; name: string }) => ({
        id: p.id, sku: p.sku, name: p.name,
      }));
      setProductResults(rows);
    } catch {
      setProductResults([]);
      toast.error("Gagal cari produk — cek koneksi");
    }
    setSearchLoading(false);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => searchProducts(productSearch), 300);
    return () => clearTimeout(t);
  }, [productSearch, searchProducts]);

  const addProduct = useCallback((product: ProductSearchResult) => {
    if (!preview) return;
    // Kalo kondisi DIFFERENT → tambah ke differentItems
    if (condition === "DIFFERENT") {
      if (differentItems.some((i) => i.productId === product.id)) {
        toast.warning("Produk sudah ditambahkan");
        return;
      }
      setDifferentItems([
        ...differentItems,
        { productId: product.id, sku: product.sku, name: product.name, quantity: 1, originalQty: 999 },
      ]);
      setProductSearch("");
      setProductResults([]);
      return;
    }
    // Kalo manual mode → tambah ke preview.items
    if (preview.items.some((i) => i.productId === product.id)) {
      toast.warning("Produk sudah ditambahkan");
      return;
    }
    setPreview({
      ...preview,
      items: [
        ...preview.items,
        { productId: product.id, sku: product.sku, name: product.name, quantity: 1, originalQty: 999 },
      ],
    });
    setProductSearch("");
    setProductResults([]);
  }, [preview, condition, differentItems]);

  const removeProduct = useCallback((productId: string) => {
    if (!preview) return;
    if (condition === "DIFFERENT") {
      setDifferentItems(differentItems.filter((i) => i.productId !== productId));
      return;
    }
    setPreview({ ...preview, items: preview.items.filter((i) => i.productId !== productId) });
  }, [preview, condition, differentItems]);

  const updateQty = useCallback((productId: string, qty: number) => {
    if (!preview) return;
    if (condition === "DIFFERENT") {
      setDifferentItems(differentItems.map((i) =>
        i.productId === productId ? { ...i, quantity: Math.max(0, qty) } : i
      ));
      return;
    }
    setPreview({
      ...preview,
      items: preview.items.map((i) =>
        i.productId === productId
          ? { ...i, quantity: preview.source !== "manual" ? Math.max(0, Math.min(i.originalQty, qty)) : Math.max(0, qty) }
          : i
      ),
    });
  }, [preview, condition, differentItems]);

  const updateWarehouse = useCallback((warehouseId: string) => {
    if (!preview) return;
    const wh = warehouses.find((w) => w.id === warehouseId);
    setPreview({ ...preview, warehouseId, warehouse: wh?.name ?? "" });
  }, [preview, warehouses]);

  const updateChannel = useCallback((channel: string) => {
    if (!preview) return;
    setPreview({ ...preview, channel });
  }, [preview]);

  const syncRTS = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RTS_SYNC_TIMEOUT_MS);
    try {
      const res = await fetch("/api/mengantar/returns/sync", {
        method: "POST",
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null) as {
        error?: unknown;
        fetchComplete?: boolean;
        upserted?: number;
        deleted?: number;
        fetched?: number;
      } | null;
      if (!res.ok) {
        toast.error(typeof data?.error === "string" ? data.error : "Sync RTS gagal");
        return;
      }
      if (data?.fetchComplete === false) {
        toast.warning("Sync RTS belum lengkap. Data yang sudah terambil tetap disimpan; retur yang tidak muncul tidak ditutup.");
        return;
      }
      const detail = `${data?.upserted ?? 0} di-upsert, ${data?.deleted ?? 0} dihapus, ${data?.fetched ?? 0} dari API`;
      toast.success(`Sync RTS Mengantar selesai — ${detail}`);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        toast.error("Sync RTS terlalu lama dan dihentikan. Coba lagi.");
        return;
      }
      toast.error("Gagal menghubungi server");
    } finally {
      clearTimeout(timer);
      setSyncing(false);
    }
  }, [syncing]);

  const cancelPreview = useCallback(() => {
    setPreview(null);
    setNotes("");
    setCondition("GOOD");
    setProductSearch("");
    setProductResults([]);
    setDifferentItems([]);
  }, []);

  const submitReturn = useCallback(async () => {
    if (!preview || submitting) return;
    if (!preview.warehouseId) {
      toast.error("Pilih gudang dulu");
      return;
    }
    const sourceItems = condition === "DIFFERENT" ? differentItems : preview.items;
    const items = sourceItems.filter((i) => i.quantity > 0).map((i) => ({
      productId: i.productId,
      quantity: i.quantity,
    }));
    if (items.length === 0) {
      toast.error(
        condition === "DIFFERENT"
          ? "Tambah produk yang sebenarnya diterima dulu"
          : "Tidak ada item dengan qty > 0"
      );
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resi: preview.resi,
          condition,
          notes,
          items,
          warehouseId: preview.warehouseId,
          channel: preview.channel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Gagal menyimpan retur");
        setSubmitting(false);
        return;
      }
      const successMsg =
        condition === "GOOD" ? `Retur ${preview.resi} tercatat — stok dikembalikan`
        : condition === "DAMAGED" ? `Retur ${preview.resi} tercatat — barang rusak (stok tidak bertambah)`
        : `Retur ${preview.resi} tercatat — barang beda, stok SKU yang diterima bertambah`;
      toast.success(successMsg);
      cancelPreview();
    } catch {
      toast.error("Gagal menghubungi server");
    }
    setSubmitting(false);
  }, [preview, submitting, condition, notes, differentItems, cancelPreview]);

  const channelColor = (ch: string) => {
    if (ch === "scalev") return "bg-primary/10 text-primary";
    if (ch === "shopee") return "bg-orange-muted text-orange";
    if (ch === "tiktok") return "bg-neutral-muted text-neutral";
    return "bg-violet-muted text-violet";
  };

  return (
    <div className="space-y-3 max-w-2xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight flex items-center gap-1.5">
            <Undo2 className="h-5 w-5" />
            Scan Retur
          </h1>
          <p className="text-[12px] text-muted-foreground">Scan resi retur, tentukan kondisi barang</p>
        </div>
        <div className="flex gap-1.5">
          <Link
            href="/packing-scan/retur/riwayat"
            className={buttonVariants({ variant: "outline", size: "sm", className: "h-8 px-2.5 text-[11px]" })}
          >
            <History className="mr-1 h-3.5 w-3.5" />
            Riwayat
          </Link>
          <Button
            size="sm"
            className="h-8 px-2.5 text-[11px]"
            onClick={syncRTS}
            disabled={syncing}
          >
            <RefreshCw className={`mr-1 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Sync..." : "Sync RTS"}
          </Button>
        </div>
      </div>

      {/* Panduan pakai */}
      <Card className="rounded-xl border-info-border bg-info-muted/50">
        <CardContent className="py-2.5 px-3">
          <button
            type="button"
            onClick={() => setGuideOpen(!guideOpen)}
            className="w-full flex items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-1.5">
              <Info className="h-4 w-4 text-info shrink-0" />
              <span className="font-semibold text-info text-[12px]">Cara pakai Scan Retur</span>
            </div>
            {guideOpen ? <ChevronUp className="h-3.5 w-3.5 text-info" /> : <ChevronDown className="h-3.5 w-3.5 text-info" />}
          </button>

          {guideOpen && (
            <div className="mt-2.5 space-y-2.5 text-[12px] text-foreground">
              <div>
                <p className="font-semibold mb-1">🎯 Kapan pakai halaman ini?</p>
                <p className="text-xs">Setiap ada paket balik (retur) dari kurir. Tujuan: mencatat resi retur + memastikan stok barang yang bagus kembali ke gudang.</p>
              </div>

              <div>
                <p className="font-semibold mb-1">📋 Langkah-langkah:</p>
                <ol className="text-xs space-y-1 list-decimal list-inside pl-1">
                  <li>Pilih mode <b>Kamera</b> (scan pakai HP) atau <b>Ketik Manual</b> (kalau barcode rusak)</li>
                  <li>Scan/ketik nomor resi yang retur</li>
                  <li>Sistem cari resi-nya di data order</li>
                  <li>Pilih <b>kondisi barang</b>:
                    <ul className="list-disc list-inside pl-4 mt-0.5">
                      <li><b className="text-success">Baik (+stok)</b> → barang masih layak jual, stok gudang bertambah otomatis</li>
                      <li><b className="text-danger">Rusak (log saja)</b> → barang nggak bisa dijual, cuma dicatat. Stok gudang <b>tidak</b> bertambah</li>
                    </ul>
                  </li>
                  <li>Cek qty per produk (boleh dikurangi kalau cuma sebagian yang retur)</li>
                  <li>Isi catatan kalau perlu (misal: "box penyok", "customer komplain warna")</li>
                  <li>Klik <b>Simpan Retur</b></li>
                </ol>
              </div>

              <div className="rounded-md bg-info-muted/60 p-2 border border-info-border">
                <p className="font-semibold mb-1">🔵 Kartu BIRU — resi terdata</p>
                <p className="text-xs mb-1">Sistem otomatis tampilin produk + gudang + channel. Ada 2 sumber:</p>
                <ul className="text-xs list-disc list-inside pl-2 space-y-0.5">
                  <li><b>RTS Mengantar</b> (badge "RTS Mengantar") — resi terdeteksi return-to-sender dari API Mengantar. Tarik datanya pakai tombol <b>Sync RTS</b> di pojok kanan atas.</li>
                  <li><b>Outbound</b> (badge channel) — resi pernah di-pack/scan di StockPilot (Shopee/Scalev/TikTok).</li>
                </ul>
              </div>

              <div className="rounded-md bg-warning-muted/60 p-2 border border-warning-border">
                <p className="font-semibold mb-1">🟡 Kartu KUNING — resi tidak terdata (isi manual)</p>
                <p className="text-xs mb-1">
                  Muncul kalau resi-nya belum ada di sistem — biasanya resi lama (sebelum pakai StockPilot) atau order dari channel yang belum kita upload.
                </p>
                <p className="text-xs">Kamu harus isi manual:</p>
                <ul className="text-xs list-disc list-inside pl-2 mt-0.5">
                  <li><b>Gudang</b> — pilih gudang mana barangnya masuk</li>
                  <li><b>Channel</b> — Shopee / Mengantar / TikTok / Scalev</li>
                  <li><b>Tambah produk</b> — cari SKU atau nama produk, klik untuk tambah. Bisa lebih dari 1 produk</li>
                  <li>Atur qty-nya, lalu pilih kondisi + simpan</li>
                </ul>
              </div>

              <div>
                <p className="font-semibold mb-1">⚠️ Hal penting:</p>
                <ul className="text-xs list-disc list-inside pl-1 space-y-0.5">
                  <li>Pastikan <b>kondisi</b> benar sebelum simpan — salah pilih "Baik" padahal rusak bikin stok sistem salah</li>
                  <li>Kalau ragu atau barang nggak bisa diidentifikasi, tanya admin dulu</li>
                  <li>Semua retur yang udah disimpan bisa dilihat lewat tombol <b>Riwayat</b> di kanan atas halaman ini</li>
                </ul>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Mode segmented */}
      <div className="flex gap-0.5 bg-muted/80 rounded-lg p-0.5 w-fit">
        <button
          onClick={() => setMode("camera")}
          className={`px-3 py-1 text-[11px] font-medium rounded-md transition-colors inline-flex items-center ${
            mode === "camera" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
          }`}
        >
          <Camera className="mr-1 h-3 w-3" />
          Kamera
        </button>
        <button
          onClick={() => setMode("manual")}
          className={`px-3 py-1 text-[11px] font-medium rounded-md transition-colors inline-flex items-center ${
            mode === "manual" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
          }`}
        >
          <Keyboard className="mr-1 h-3 w-3" />
          Ketik Manual
        </button>
      </div>

      {/* Scanner */}
      {mode === "camera" ? (
        <BarcodeScanner onScan={lookupResi} enabled={!loading && !preview} />
      ) : (
        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <Input
            placeholder="Ketik nomor resi retur..."
            value={manualResi}
            onChange={(e) => setManualResi(e.target.value)}
            className="flex-1 h-12 text-lg font-mono"
            autoFocus
            disabled={!!preview}
          />
          <Button type="submit" disabled={loading || !manualResi.trim() || !!preview} className="h-12 px-6">
            {loading ? "..." : "Lookup"}
          </Button>
        </form>
      )}

      {/* Preview */}
      {preview && (
        <Card className={`rounded-xl ${preview.source === "manual" ? "border-warning-border bg-warning-muted/50" : "border-info-border bg-info-muted/50"}`}>
          <CardContent className="py-3 px-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5">
              <Undo2 className={`h-4 w-4 ${preview.source === "manual" ? "text-warning" : "text-info"}`} />
              <span className="font-semibold text-foreground text-[13px]">
                {preview.source === "manual" ? "Retur Manual" : "Konfirmasi Retur"}
              </span>
              {preview.source === "pending_return" && (
                <Badge className="bg-warning-muted text-warning border border-warning-border text-[10px] px-1.5 py-0 h-4">RTS Mengantar</Badge>
              )}
              {isLookupSource && (
                <Badge className={`${channelColor(preview.channel)} text-[10px] px-1.5 py-0 h-4`}>{preview.channel}</Badge>
              )}
            </div>
            <div className="text-[12px]">
              <p><span className="text-muted-foreground">Resi:</span> <span className="font-mono">{preview.resi}</span></p>
              {preview.source === "manual" && (
                <p className="text-[11px] text-warning mt-0.5">Resi tidak terdata. Isi gudang, channel, dan produk manual.</p>
              )}
            </div>

            {/* Manual mode: pilih warehouse + channel.
                Untuk STAFF (warehouses cuma 1, scope-nya), gudang ditampilkan static — auto-set ke gudang mereka. */}
            {preview.source === "manual" ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="min-w-0">
                  <label className="text-xs text-muted-foreground">Gudang</label>
                  {warehouses.length <= 1 ? (
                    <div className="h-9 mt-0.5 px-3 flex items-center text-sm bg-muted/40 rounded-md border border-input">
                      {preview.warehouse || warehouses[0]?.name || "—"}
                    </div>
                  ) : (
                    <Select value={preview.warehouseId} onValueChange={(v) => updateWarehouse(v ?? "")}>
                      <SelectTrigger className="h-9 mt-0.5 w-full">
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
                <div className="min-w-0">
                  <label className="text-xs text-muted-foreground">Channel</label>
                  <Select value={preview.channel} onValueChange={(v) => updateChannel(v ?? "")}>
                    <SelectTrigger className="h-9 mt-0.5 w-full">
                      <SelectValue placeholder="Pilih channel">
                        {(v: string | null) => CHANNEL_LABELS[v ?? ""] ?? "Pilih channel"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mengantar">Mengantar</SelectItem>
                      <SelectItem value="shopee">Shopee</SelectItem>
                      <SelectItem value="tiktok">TikTok</SelectItem>
                      <SelectItem value="scalev">Scalev</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : (
              <p className="text-sm"><span className="text-muted-foreground">Gudang:</span> {preview.warehouse}</p>
            )}

            {/* Kondisi */}
            <div className="flex flex-wrap gap-2">
              <Button
                variant={condition === "GOOD" ? "default" : "outline"}
                size="sm"
                className={condition === "GOOD" ? "bg-success-solid text-white hover:bg-success-solid/85" : ""}
                onClick={() => setCondition("GOOD")}
              >
                <CheckCircle className="mr-1.5 h-4 w-4" />
                Baik (+stok)
              </Button>
              <Button
                variant={condition === "DAMAGED" ? "default" : "outline"}
                size="sm"
                className={condition === "DAMAGED" ? "bg-danger-solid text-white hover:bg-danger-solid/85" : ""}
                onClick={() => setCondition("DAMAGED")}
              >
                <AlertCircle className="mr-1.5 h-4 w-4" />
                Rusak (log saja)
              </Button>
              <Button
                variant={condition === "DIFFERENT" ? "default" : "outline"}
                size="sm"
                className={condition === "DIFFERENT" ? "bg-warning-solid text-white hover:bg-warning-solid/85" : ""}
                onClick={() => setCondition("DIFFERENT")}
              >
                <AlertCircle className="mr-1.5 h-4 w-4" />
                Beda (input SKU)
              </Button>
            </div>

            {condition === "DIFFERENT" && (
              <p className="text-[11px] text-warning bg-warning-muted/60 border border-warning-border rounded-md px-2 py-1.5">
                Barang yang balik beda dari resi. Input SKU + qty yang sebenarnya diterima — stok akan bertambah sesuai input.
              </p>
            )}

            {/* Items */}
            <div className="space-y-2">
              {displayedItems.length === 0 && canEditItems && (
                <p className="text-xs text-muted-foreground italic">Belum ada produk. Tambah dari bawah.</p>
              )}
              {displayedItems.map((item) => (
                <div key={item.productId} className="rounded-md border bg-card p-2 flex items-center justify-between gap-2">
                  <div className="text-xs flex-1 min-w-0">
                    <p className="font-mono text-primary truncate">{item.sku}</p>
                    <p className="text-muted-foreground truncate">{item.name}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Input
                      type="number"
                      min={0}
                      max={condition !== "DIFFERENT" && isLookupSource ? item.originalQty : undefined}
                      value={item.quantity}
                      onChange={(e) => updateQty(item.productId, parseInt(e.target.value) || 0)}
                      className="w-16 h-8 text-center text-sm"
                    />
                    {canEditItems ? (
                      <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-danger" onClick={() => removeProduct(item.productId)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">/ {item.originalQty}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Product search — muncul kalo manual mode atau kondisi DIFFERENT */}
            {canEditItems && (
              <div className="border-t pt-2 space-y-2">
                <label className="text-xs text-muted-foreground">
                  {condition === "DIFFERENT" ? "Tambah SKU yang diterima" : "Tambah produk"}
                </label>
                <Input
                  placeholder="Cari SKU atau nama produk..."
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  className="h-9 text-sm"
                />
                {productSearch && (
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {searchLoading ? (
                      <p className="text-xs text-muted-foreground py-1">Mencari...</p>
                    ) : productResults.length === 0 ? (
                      <p className="text-xs text-muted-foreground py-1">Tidak ada hasil</p>
                    ) : productResults.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => addProduct(p)}
                        className="w-full text-left text-xs p-1.5 rounded hover:bg-warning-muted border flex items-center justify-between"
                      >
                        <span>
                          <span className="font-mono text-primary">{p.sku}</span> — {p.name}
                        </span>
                        <Plus className="h-3 w-3 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Notes */}
            <textarea
              placeholder="Catatan (opsional)..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full text-sm border rounded-md p-2 min-h-[60px]"
            />

            {/* Actions */}
            <div className="flex gap-2 pt-2">
              <Button onClick={submitReturn} disabled={submitting} className="flex-1">
                {submitting ? "..." : "Simpan Retur"}
              </Button>
              <Button variant="outline" onClick={cancelPreview} disabled={submitting}>
                Batal
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {lastError && !preview && (
        <Card className="border-danger-border bg-danger-muted/50">
          <CardContent className="py-4 flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-danger shrink-0" />
            <span className="text-sm text-danger">{lastError}</span>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
