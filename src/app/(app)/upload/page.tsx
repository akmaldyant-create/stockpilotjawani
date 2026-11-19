"use client";

import { useState, useCallback, useEffect } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Upload, CheckCircle, AlertCircle, ShoppingCart, Warehouse, ArrowUpCircle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { parseFile, type ParseResult } from "@/lib/import-parser";

type UploadTab = "sales" | "stok" | "outflow";
type UploadStep = "upload" | "preview" | "mapping" | "result";

interface PreviewResult {
  totalRows: number;
  skipped: number;
  matched: { sku: string; name: string; itemName: string; qty: number }[];
  unmatched: { itemName: string; qty: number; skuInduk?: string; namaVariasi?: string }[];
  matchedCount: number;
  unmatchedCount: number;
  products: { id: string; sku: string; name: string }[];
}

interface UploadResult {
  processed?: number;
  salesProcessed?: number;
  outflowProcessed?: number;
  pendingCreated?: number;
  pendingSkipped?: number;
  skipped?: number;
  deleted?: number;
  noWarehouseCount?: number;
  unmappedCount?: number;
  errors?: string[];
  unmatched?: string[];
  matched?: Record<string, string>;
  warehouses?: string[];
  productSummary?: { sku: string; name: string; qty: number }[];
  unmatchedSkus?: string[];
}

export default function QuickUploadPage() {
  const { data: session } = useSession();
  const isOwner = session?.user?.role === "OWNER";
  const [activeTab, setActiveTab] = useState<UploadTab>("sales");
  const [step, setStep] = useState<UploadStep>("upload");
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [detectedFormat, setDetectedFormat] = useState<"scalev" | "shopee" | "gudang" | "mengantar" | "unknown">("unknown");
  const [previewData, setPreviewData] = useState<PreviewResult | null>(null);
  const [mappingSearch, setMappingSearch] = useState<Record<string, string>>({});
  const [mappingDropdown, setMappingDropdown] = useState<string | null>(null);
  const [pendingScan, setPendingScan] = useState(true); // default: pending scan mode (new)

  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    fetch("/api/warehouses").then(r => r.json()).then(d => { if (Array.isArray(d)) setWarehouses(d); }).catch(() => {});
  }, []);

  const handleFile = useCallback(async (file: File) => {
    try {
      const parsed = await parseFile(file);
      setParseResult(parsed);

      // Auto-detect format
      const type = parsed.detectedType;
      if (type === "scalev") setDetectedFormat("scalev");
      else if (type === "shopee") setDetectedFormat("shopee");
      else if (type === "mengantar") setDetectedFormat("mengantar");
      else if (type === "gudang" || type === "stock") setDetectedFormat("gudang");
      else setDetectedFormat("unknown");

      setStep("preview");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membaca file");
    }
  }, []);

  function handleDrop(e: React.DragEvent) {
    e.preventDefault(); setDragActive(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = "";
  }

  // Step 1: Preview — check matching before upload
  async function handlePreview() {
    if (!parseResult) return;
    if (activeTab === "stok") { handleUpload(); return; } // Stok goes straight to upload

    setUploading(true);
    try {
      let previewRows: Record<string, string>[];
      if (detectedFormat === "scalev") {
        previewRows = parseResult.rows.map((row) => ({
          item_name: row["item_name"] ?? "",
          item_quantity: row["item_quantity"] ?? "0",
          order_status: row["order_status"] ?? "",
          origin: row["origin"] ?? "",
        }));
      } else if (detectedFormat === "shopee") {
        previewRows = parseResult.rows.map((row) => ({
          skuInduk: row["SKU Induk"] ?? "",
          namaVariasi: row["Nama Variasi"] ?? "",
          jumlah: row["Jumlah"] ?? "0",
          status: row["Status Pesanan"] ?? "",
        }));
      } else if (detectedFormat === "mengantar") {
        previewRows = parseResult.rows.map((row) => ({
          goodsDescription: row["Goods Description"] ?? "",
          senderName: row["Sender Name"] ?? "",
          quantity: row["Quantity"] ?? "1",
          lastStatus: row["Last Status"] ?? "",
        }));
      } else {
        handleUpload(); return;
      }

      const res = await fetch("/api/upload/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: detectedFormat, rows: previewRows }),
      });
      const data = await res.json();
      if (!res.ok) { toast.error(data.error || "Preview gagal"); setUploading(false); return; }

      setPreviewData(data);
      if (data.unmatchedCount > 0) {
        setStep("mapping");
        toast.warning(`${data.unmatchedCount} produk belum termapping`);
      } else {
        // All matched — go straight to upload
        setUploading(false);
        handleUpload();
        return;
      }
    } catch { toast.error("Preview gagal"); }
    setUploading(false);
  }

  // Save mapping for an unmatched item (inline)
  async function handleInlineMapping(itemName: string, productId: string) {
    try {
      if (detectedFormat === "shopee") {
        const item = previewData?.unmatched.find(u => u.itemName === itemName);
        await fetch("/api/shopee-mapping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ skuInduk: item?.skuInduk, namaVariasi: item?.namaVariasi, productId }),
        });
      } else {
        await fetch("/api/scalev-mapping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemName, productId }),
        });
      }
      // Remove from unmatched list
      setPreviewData((prev) => prev ? {
        ...prev,
        unmatched: prev.unmatched.filter(u => u.itemName !== itemName),
        unmatchedCount: prev.unmatchedCount - 1,
      } : null);
      setMappingDropdown(null);
      setMappingSearch((s) => { const next = { ...s }; delete next[itemName]; return next; });
      toast.success("Mapping disimpan");
    } catch { toast.error("Gagal menyimpan mapping"); }
  }

  // Step 2: Actual upload
  async function handleUpload() {
    if (!parseResult) return;
    setUploading(true);

    let endpoint: string;
    let payload: unknown;

    if (activeTab === "sales") {
      // Sales upload — Scalev or Shopee (sales only, no outflow)
      if (detectedFormat === "scalev") {
        endpoint = "/api/upload/scalev";
        payload = {
          mode: "sales",
          dateFrom, dateTo,
          rows: parseResult.rows.map((row) => ({
            item_name: row["item_name"] ?? "",
            item_quantity: row["item_quantity"] ?? "0",
            date: row["confirmed_time"] ?? row["completed_time"] ?? row["paid_time"] ?? "",
            order_status: row["order_status"] ?? "",
            shipped_time: row["shipped_time"] ?? "",
            origin: row["origin"] ?? "",
          })),
        };
      } else if (detectedFormat === "shopee") {
        endpoint = "/api/upload/shopee";
        payload = {
          mode: "sales",
          dateFrom, dateTo,
          rows: parseResult.rows.map((row) => ({
            skuInduk: row["SKU Induk"] ?? "",
            namaVariasi: row["Nama Variasi"] ?? "",
            jumlah: row["Jumlah"] ?? "0",
            status: row["Status Pesanan"] ?? "",
            waktuPembayaran: row["Waktu Pembayaran Dilakukan"] ?? "",
            waktuPengiriman: row["Waktu Pengiriman Diatur"] ?? "",
            waktuPesananDibuat: row["Waktu Pesanan Dibuat"] ?? "",
          })),
        };
      } else {
        toast.error("Format file tidak dikenali sebagai Scalev atau Shopee");
        setUploading(false);
        return;
      }
    } else if (activeTab === "stok") {
      // Stok gudang upload
      if (detectedFormat === "gudang" || parseResult.detectedType === "gudang" || parseResult.detectedType === "stock") {
        const isGudang = parseResult.detectedType === "gudang";
        endpoint = isGudang ? "/api/upload/gudang" : "/api/upload/stock";
        payload = isGudang
          ? { headers: parseResult.headers, rows: parseResult.rows }
          : {
              rows: parseResult.rows.map((row) => {
                const mapped: Record<string, string> = {};
                for (const [key, value] of Object.entries(row)) {
                  const lower = key.toLowerCase().trim();
                  mapped[lower] = value;
                  if (lower === "kode" || lower === "kode_produk") mapped["sku"] = value;
                  if (lower === "stok_kediri") mapped["stock_kediri"] = value;
                  if (lower === "stok_bogor") mapped["stock_bogor"] = value;
                  if (lower === "stok_depok") mapped["stock_depok"] = value;
                }
                return mapped;
              }),
            };
      } else {
        toast.error("Format file tidak dikenali sebagai data stok gudang");
        setUploading(false);
        return;
      }
    } else {
      // Outflow — Scalev dihilangkan (per konsep: Scalev = sales-only source).
      // Source outflow yang diizinkan: Shopee + Mengantar + TikTok (future).
      if (detectedFormat === "scalev") {
        toast.error("Scalev tidak bisa dipakai untuk Barang Keluar. Upload ke tab Sales saja.");
        setUploading(false);
        return;
      }
      if (detectedFormat === "shopee") {
        endpoint = "/api/upload/shopee";
        payload = {
          mode: "outflow",
          pendingScan,
          dateFrom, dateTo,
          rows: parseResult.rows.map((row) => ({
            skuInduk: row["SKU Induk"] ?? "",
            namaVariasi: row["Nama Variasi"] ?? "",
            jumlah: row["Jumlah"] ?? "0",
            status: row["Status Pesanan"] ?? "",
            resi: row["No. Resi"] ?? "",
            waktuPembayaran: row["Waktu Pembayaran Dilakukan"] ?? "",
            waktuPengiriman: row["Waktu Pengiriman Diatur"] ?? "",
            waktuPesananDibuat: row["Waktu Pesanan Dibuat"] ?? "",
          })),
        };
      } else if (detectedFormat === "mengantar") {
        endpoint = "/api/upload/mengantar";
        payload = {
          pendingScan,
          dateFrom, dateTo,
          rows: parseResult.rows.map((row) => ({
            goodsDescription: row["Goods Description"] ?? "",
            quantity: row["Quantity"] ?? "1",
            senderName: row["Sender Name"] ?? "",
            createDate: row["Create Date"] ?? "",
            trackingId: row["Tracking ID"] ?? "",
            lastStatus: row["Last Status"] ?? "",
          })),
        };
      } else {
        toast.error("Format file tidak dikenali");
        setUploading(false);
        return;
      }
    }

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) { toast.error(data.error || "Upload gagal"); setUploading(false); return; }

      setResult(data);
      setStep("result");

      const total = data.processed ?? data.salesProcessed ?? data.pendingCreated ?? 0;
      const unmapped = data.unmatched?.length ?? data.unmappedCount ?? 0;
      if (data.pendingCreated > 0) toast.success(`${data.pendingCreated} order masuk antrian packing`);
      else if (unmapped > 0) toast.warning(`${total} diproses, ${unmapped} item belum termapping`);
      else toast.success(`${total} data berhasil diproses`);
    } catch { toast.error("Upload gagal"); }
    setUploading(false);
  }

  function reset() {
    setStep("upload");
    setParseResult(null);
    setResult(null);
    setDateFrom("");
    setDateTo("");
    setDetectedFormat("unknown");
    setPreviewData(null);
    setMappingSearch({});
    setMappingDropdown(null);
  }

  function switchTab(tab: UploadTab) {
    setActiveTab(tab);
    reset();
  }

  const previewHeaders =
    detectedFormat === "scalev"
      ? ["item_name", "item_quantity", "order_status", "confirmed_time", "origin"]
      : detectedFormat === "shopee"
      ? ["SKU Induk", "Nama Variasi", "Jumlah", "Status Pesanan", activeTab === "outflow" ? "Waktu Pengiriman Diatur" : "Waktu Pembayaran Dilakukan"]
      : detectedFormat === "mengantar"
      ? ["Goods Description", "Quantity", "Sender Name", "Last Status", "Create Date"]
      : parseResult?.headers ?? [];

  const needsDateRange = activeTab === "sales" || activeTab === "outflow";
  const canUpload = parseResult && detectedFormat !== "unknown" && (!needsDateRange || (dateFrom && dateTo));

  const [resetting, setResetting] = useState(false);
  const [resetDialog, setResetDialog] = useState<null | "sales" | "mutations">(null);
  const [resetPhrase, setResetPhrase] = useState("");

  function openResetDialog(type: "sales" | "mutations") {
    setResetPhrase("");
    setResetDialog(type);
  }

  function closeResetDialog() {
    if (resetting) return;
    setResetDialog(null);
    setResetPhrase("");
  }

  async function submitReset() {
    if (!resetDialog) return;
    if (resetPhrase.trim() !== "HAPUS") {
      toast.error("Ketik HAPUS untuk konfirmasi");
      return;
    }
    const type = resetDialog;
    setResetting(true);
    try {
      const res = await fetch("/api/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, confirm: "HAPUS" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(data.message);
      setResetDialog(null);
      setResetPhrase("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reset gagal");
    }
    setResetting(false);
  }

  const tabConfig = [
    { key: "sales" as UploadTab, label: "Data Sales", icon: ShoppingCart, color: "text-primary", desc: "Upload data penjualan dari Scalev atau Shopee" },
    { key: "stok" as UploadTab, label: "Stok Gudang", icon: Warehouse, color: "text-info", desc: "Upload snapshot stok terkini per gudang" },
    { key: "outflow" as UploadTab, label: "Barang Keluar", icon: ArrowUpCircle, color: "text-danger", desc: "Upload data shipped untuk mutasi barang keluar" },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">Quick Upload</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Import data sales, stok gudang, dan mutasi barang</p>
      </div>

      {/* Tab selector */}
      <div className="flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1">
        {tabConfig.map((t) => (
          <button
            key={t.key}
            onClick={() => switchTab(t.key)}
            className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors ${
              activeTab === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <t.icon className={`h-4 w-4 ${activeTab === t.key ? t.color : ""}`} />
            {t.label}
          </button>
        ))}
      </div>

      {step === "upload" && (
        <div className="grid gap-4 md:grid-cols-2">
          {/* Drop zone */}
          <Card
            className={`border-2 border-dashed transition-colors cursor-pointer ${
              dragActive ? "border-primary bg-primary/5" : "border-border"
            }`}
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => document.getElementById("file-input")?.click()}
          >
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Upload className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="font-medium mb-1">Drag & drop file atau klik untuk upload</p>
              <p className="text-sm text-muted-foreground">CSV, XLS, atau XLSX</p>
              <input id="file-input" type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleFileInput} />
            </CardContent>
          </Card>

          {/* Info panel per tab */}
          <div className="space-y-3">
            {activeTab === "sales" && (
              <>
                <Card className="border-primary/30 bg-primary/5">
                  <CardContent className="py-4 text-sm">
                    <p className="font-medium text-primary mb-2">Data Sales</p>
                    <p className="text-muted-foreground">Upload file Scalev CSV atau Shopee Excel. Sistem otomatis detect format.</p>
                    <ul className="text-xs text-muted-foreground mt-2 space-y-1">
                      <li>• <strong>Scalev</strong>: sales dari <code>confirmed_time</code></li>
                      <li>• <strong>Shopee</strong>: sales dari <code>Waktu Pembayaran</code></li>
                      <li>• Data lama di periode yang sama akan di-replace</li>
                    </ul>
                  </CardContent>
                </Card>
                {isOwner && (
                <button
                  onClick={() => openResetDialog("sales")}
                  disabled={resetting}
                  className="flex items-center gap-1.5 text-xs text-danger hover:text-danger transition-colors mt-1"
                >
                  <Trash2 className="h-3 w-3" />
                  {resetting ? "Mereset..." : "Reset semua data sales"}
                </button>
                )}
              </>
            )}
            {activeTab === "stok" && (
              <Card className="border-info-border bg-info-muted/50">
                <CardContent className="py-4 text-sm">
                  <p className="font-medium text-info mb-2">Stok Gudang (Snapshot)</p>
                  <p className="text-muted-foreground">Upload file stok terkini dari masing-masing gudang. Stok akan di-overwrite dengan nilai baru.</p>
                  <ul className="text-xs text-muted-foreground mt-2 space-y-1">
                    <li>• Kolom: <code>SKU</code> + <code>Gudang</code> + <code>Stock Sekarang</code></li>
                    <li>• Atau: <code>SKU</code> + <code>stock_kediri</code> + <code>stock_bogor</code> + <code>stock_depok</code></li>
                  </ul>
                </CardContent>
              </Card>
            )}
            {activeTab === "outflow" && (
              <>
              <Card className="border-danger-border bg-danger-muted/50">
                <CardContent className="py-4 text-sm">
                  <p className="font-medium text-danger mb-2">Barang Keluar (Shipped)</p>
                  <p className="text-muted-foreground">Upload Shopee Excel atau Data Mengantar. <strong>Scalev tidak bisa dipakai</strong> untuk Barang Keluar — Scalev = sumber sales.</p>
                  <div className="flex items-center gap-2 mt-3 p-2 rounded-md bg-card border">
                    <button
                      onClick={() => setPendingScan(!pendingScan)}
                      className={`relative w-9 h-5 rounded-full transition-colors ${pendingScan ? "bg-primary" : "bg-neutral-border"}`}
                    >
                      <span className={`block w-4 h-4 rounded-full bg-card shadow transition-transform absolute top-0.5 ${pendingScan ? "translate-x-4.5" : "translate-x-0.5"}`} />
                    </button>
                    <span className="text-xs font-medium">{pendingScan ? "Tunggu scan packing" : "Langsung catat barang keluar"}</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    {pendingScan
                      ? "Stok belum berkurang. Order masuk antrian packing, scan resi untuk konfirmasi barang keluar."
                      : "Stok langsung berkurang saat upload (mode lama)."}
                  </p>
                </CardContent>
              </Card>
              {isOwner && (
              <button
                onClick={() => openResetDialog("mutations")}
                disabled={resetting}
                className="flex items-center gap-1.5 text-xs text-danger hover:text-danger transition-colors mt-1"
              >
                <Trash2 className="h-3 w-3" />
                {resetting ? "Mereset..." : "Reset semua mutasi stok"}
              </button>
              )}
              </>
            )}
          </div>
        </div>
      )}

      {step === "preview" && parseResult && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 flex-wrap">
            <Badge variant="secondary">{parseResult.rows.length} baris</Badge>
            <Badge className={`${
              detectedFormat === "scalev" ? "bg-primary/10 text-primary" :
              detectedFormat === "shopee" ? "bg-orange-muted text-orange" :
              detectedFormat === "mengantar" ? "bg-violet-muted text-violet" :
              detectedFormat === "gudang" ? "bg-info-muted text-info" :
              "bg-neutral-muted text-foreground"
            } hover:bg-opacity-100`}>
              {detectedFormat === "scalev" ? "Scalev CSV" :
               detectedFormat === "shopee" ? "Shopee Excel" :
               detectedFormat === "mengantar" ? "Data Mengantar" :
               detectedFormat === "gudang" ? "Stok Gudang" :
               "Format tidak dikenali"}
            </Badge>
          </div>

          {needsDateRange && (
            <Card className="border-border/60">
              <CardContent className="py-4">
                <p className="text-sm font-medium mb-2">Periode Data</p>
                <p className="text-xs text-muted-foreground mb-3">
                  Data {activeTab === "sales" ? "sales" : "mutasi keluar"} di periode ini akan <strong>dihapus dan diganti</strong> dengan data baru.
                </p>
                <div className="flex gap-3 items-center">
                  <div>
                    <label className="text-xs text-muted-foreground">Dari</label>
                    <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-9 w-44 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground">Sampai</label>
                    <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-9 w-44 text-sm mt-1" />
                  </div>
                  {(!dateFrom || !dateTo) && <p className="text-xs text-warning mt-4">Wajib isi periode</p>}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="py-4">
              <p className="text-sm font-medium mb-3">Preview Data (10 baris pertama)</p>
              <div className="overflow-x-auto">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                  <TableHeader>
                    <TableRow>
                      {previewHeaders.filter(h => parseResult.headers.includes(h)).map((h) => (
                        <TableHead key={h}>{h}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {parseResult.rows.slice(0, 10).map((row, i) => (
                      <TableRow key={i}>
                        {previewHeaders.filter(h => parseResult.headers.includes(h)).map((h) => (
                          <TableCell key={h} className="max-w-[300px] truncate">{row[h]}</TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <div className="flex gap-3">
            <Button onClick={handlePreview} disabled={uploading || !canUpload}>
              {uploading ? "Mengupload..." : `Upload ${parseResult.rows.length} baris`}
            </Button>
            <Button variant="outline" onClick={reset}>Batal</Button>
          </div>
        </div>
      )}

      {/* MAPPING STEP — show unmatched items for inline mapping */}
      {step === "mapping" && previewData && (
        <div className="space-y-4">
          <Card>
            <CardContent className="py-6">
              <div className="flex items-center gap-4 mb-4">
                <div className="flex-1">
                  <p className="text-lg font-bold">Preview Upload</p>
                  <p className="text-sm text-muted-foreground">
                    {previewData.matchedCount} produk matched • <span className="text-warning font-medium">{previewData.unmatchedCount} belum termapping</span>
                  </p>
                </div>
                <Badge variant="secondary">{previewData.totalRows} baris valid</Badge>
              </div>

              {/* Matched summary */}
              {previewData.matched.length > 0 && (
                <div className="mb-4">
                  <p className="text-sm font-medium text-primary mb-2">Produk Matched ({previewData.matchedCount})</p>
                  <div className="max-h-40 overflow-auto rounded-md border border-border/40">
                    <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                      <TableHeader>
                        <TableRow className="bg-muted/30">
                          <TableHead className="text-xs sticky top-0 bg-muted/80">SKU</TableHead>
                          <TableHead className="text-xs sticky top-0 bg-muted/80">Nama</TableHead>
                          <TableHead className="text-xs text-right sticky top-0 bg-muted/80">Qty</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {previewData.matched.map((m) => (
                          <TableRow key={m.sku}>
                            <TableCell className="font-mono text-xs text-primary py-1.5">{m.sku}</TableCell>
                            <TableCell className="text-sm py-1.5">{m.name}</TableCell>
                            <TableCell className="text-right font-semibold py-1.5">{m.qty.toLocaleString()}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {/* Unmatched items with inline mapping */}
              {previewData.unmatched.length > 0 && (
                <div className="mb-4">
                  <p className="text-sm font-medium text-warning mb-2 flex items-center gap-1">
                    <AlertCircle className="h-4 w-4" />
                    Belum Termapping ({previewData.unmatchedCount}) — mapping sekarang atau skip
                  </p>
                  <div className="max-h-64 overflow-auto rounded-md border border-warning-border bg-warning-muted/30">
                    <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                      <TableHeader>
                        <TableRow className="bg-warning-muted/50">
                          <TableHead className="text-xs sticky top-0 bg-warning-muted/80">Item Name</TableHead>
                          <TableHead className="text-xs text-right sticky top-0 bg-warning-muted/80">Qty</TableHead>
                          <TableHead className="text-xs sticky top-0 bg-warning-muted/80">Pilih Produk</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {previewData.unmatched.map((item) => {
                          const searchVal = mappingSearch[item.itemName] ?? "";
                          const isOpen = mappingDropdown === item.itemName;
                          const filteredProducts = searchVal
                            ? previewData.products.filter(p => p.sku.toLowerCase().includes(searchVal.toLowerCase()) || p.name.toLowerCase().includes(searchVal.toLowerCase())).slice(0, 15)
                            : previewData.products.slice(0, 15);

                          return (
                            <TableRow key={item.itemName}>
                              <TableCell className="text-sm py-2 font-medium">{item.itemName}</TableCell>
                              <TableCell className="text-right py-2">{item.qty}</TableCell>
                              <TableCell className="py-2">
                                <div className="relative">
                                  <input
                                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
                                    placeholder="Ketik SKU atau nama..."
                                    value={searchVal}
                                    onChange={(e) => { setMappingSearch(s => ({ ...s, [item.itemName]: e.target.value })); setMappingDropdown(item.itemName); }}
                                    onFocus={() => setMappingDropdown(item.itemName)} onBlur={() => setTimeout(() => setMappingDropdown(null), 200)}
                                  />
                                  {isOpen && (
                                    <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-40 overflow-auto">
                                      {filteredProducts.length === 0 ? (
                                        <div className="p-2 text-xs text-muted-foreground">Tidak ditemukan</div>
                                      ) : filteredProducts.map(p => (
                                        <button key={p.id} className="w-full text-left px-2 py-1.5 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/20 last:border-0" onClick={() => handleInlineMapping(item.itemName, p.id)}>
                                          <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                                          <span className="truncate text-muted-foreground text-xs">{p.name}</span>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="flex gap-3">
            <Button onClick={() => { setStep("preview"); handleUpload(); }} disabled={uploading}>
              {uploading ? "Mengupload..." : previewData.unmatchedCount > 0 ? `Lanjut Upload (skip ${previewData.unmatchedCount} unmapped)` : `Upload ${previewData.totalRows} baris`}
            </Button>
            <Button variant="outline" onClick={reset}>Batal</Button>
          </div>
        </div>
      )}

      {step === "result" && result && (
        <div className="space-y-4">
          <Card>
            <CardContent className="py-8 text-center space-y-3">
              <CheckCircle className="h-12 w-12 text-success mx-auto" />
              <p className="text-xl font-bold">Upload Selesai</p>
              <div className="flex justify-center gap-4 text-sm flex-wrap">
                {(result.processed ?? 0) > 0 && <span className="text-success">{result.processed} berhasil</span>}
                {(result.salesProcessed ?? 0) > 0 && <span className="text-success">{result.salesProcessed} sales diproses</span>}
                {(result.outflowProcessed ?? 0) > 0 && <span className="text-info">{result.outflowProcessed} mutasi keluar</span>}
                {(result.pendingCreated ?? 0) > 0 && <span className="text-violet">{result.pendingCreated} antrian packing</span>}
                {(result.pendingSkipped ?? 0) > 0 && <span className="text-muted-foreground">{result.pendingSkipped} resi sudah ada</span>}
                {(result.deleted ?? 0) > 0 && <span className="text-info">{result.deleted} data lama dihapus</span>}
                {(result.skipped ?? 0) > 0 && <span className="text-warning">{result.skipped} dilewati</span>}
                {(result.noWarehouseCount ?? 0) > 0 && <span className="text-warning">{result.noWarehouseCount} tanpa gudang</span>}
              </div>

              {result.warehouses && result.warehouses.length > 0 && (
                <div className="flex justify-center gap-2 mt-2">
                  {result.warehouses.map((wh) => (
                    <Badge key={wh} className="bg-primary/10 text-primary hover:bg-primary/10 capitalize">{wh}</Badge>
                  ))}
                </div>
              )}

              {result.matched && Object.keys(result.matched).length > 0 && (
                <div className="text-left max-w-lg mx-auto mt-4">
                  <p className="text-sm font-medium text-primary mb-2">Produk matched ({Object.keys(result.matched).length}):</p>
                  <div className="max-h-32 overflow-y-auto text-xs space-y-1">
                    {Object.entries(result.matched).map(([name, sku]) => (
                      <div key={name} className="flex justify-between text-muted-foreground">
                        <span className="truncate mr-2">{name}</span>
                        <span className="font-mono text-primary shrink-0">{sku}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.unmatched && result.unmatched.length > 0 && (
                <div className="text-left max-w-lg mx-auto mt-4">
                  <p className="text-sm font-medium flex items-center gap-1 text-warning mb-2">
                    <AlertCircle className="h-4 w-4" /> Belum termapping ({result.unmatched.length}):
                  </p>
                  <ul className="text-xs text-muted-foreground space-y-1 max-h-32 overflow-y-auto">
                    {result.unmatched.slice(0, 20).map((name, i) => <li key={i}>{name}</li>)}
                    {result.unmatched.length > 20 && <li>...dan {result.unmatched.length - 20} lainnya</li>}
                  </ul>
                </div>
              )}

              {/* Unmatched SKUs from stok gudang upload */}
              {result.unmatchedSkus && result.unmatchedSkus.length > 0 && (
                <div className="text-left max-w-lg mx-auto mt-4">
                  <p className="text-sm font-medium flex items-center gap-1 text-danger mb-2">
                    <AlertCircle className="h-4 w-4" /> {result.unmatchedSkus.length} SKU tidak ditemukan di database:
                  </p>
                  <div className="max-h-40 overflow-y-auto text-xs space-y-1 bg-danger-muted rounded-lg p-3">
                    {result.unmatchedSkus.map((sku, i) => (
                      <div key={i} className="font-mono text-danger">{sku}</div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">SKU di atas tidak ter-update stoknya. Pastikan SKU di file sesuai dengan SKU di StockPilot.</p>
                </div>
              )}

              {result.errors && result.errors.length > 0 && (
                <div className="text-left max-w-lg mx-auto mt-4">
                  <p className="text-sm font-medium flex items-center gap-1 text-warning mb-2">
                    <AlertCircle className="h-4 w-4" /> Peringatan:
                  </p>
                  <ul className="text-xs text-muted-foreground space-y-1 max-h-32 overflow-y-auto">
                    {result.errors.slice(0, 20).map((err, i) => <li key={i}>{err}</li>)}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
          {/* Product Summary Table */}
          {result.productSummary && result.productSummary.length > 0 && (
            <Card>
              <CardContent className="py-4">
                <p className="text-sm font-medium mb-3">Ringkasan Penjualan per Produk ({result.productSummary.length} SKU)</p>
                <div className="max-h-[400px] overflow-auto rounded-md border border-border/40">
                  <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                    <TableHeader>
                      <TableRow className="bg-muted/30">
                        <TableHead className="sticky top-0 bg-muted/80 text-xs">No</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 text-xs">SKU</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 text-xs">Nama Produk (Scalev)</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 text-xs text-right">Total Qty</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.productSummary.map((p, i) => (
                        <TableRow key={p.sku} className="hover:bg-muted/20">
                          <TableCell className="text-xs text-muted-foreground">{i + 1}</TableCell>
                          <TableCell className="font-mono text-xs text-primary">{p.sku}</TableCell>
                          <TableCell className="text-sm">{p.name}</TableCell>
                          <TableCell className="text-right font-semibold">{p.qty.toLocaleString()}</TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-muted/20 font-semibold">
                        <TableCell colSpan={3} className="text-right text-sm">Total:</TableCell>
                        <TableCell className="text-right text-sm">{result.productSummary.reduce((s, p) => s + p.qty, 0).toLocaleString()}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          )}

          <Button onClick={reset}>Upload Lagi</Button>
        </div>
      )}

      {resetDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={closeResetDialog}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold mb-1">Reset {resetDialog === "sales" ? "data sales" : "mutasi stok"}</h3>
            <p className="text-[12px] text-muted-foreground mb-3">
              Tindakan ini menghapus semua {resetDialog === "sales" ? "data sales" : "mutasi stok"} dan tidak bisa dibatalkan.
              Ketik HAPUS untuk melanjutkan.
            </p>
            <form onSubmit={(e) => { e.preventDefault(); submitReset(); }} className="space-y-3">
              <Input
                value={resetPhrase}
                onChange={(e) => setResetPhrase(e.target.value)}
                placeholder="HAPUS"
                autoComplete="off"
                autoFocus
                className="h-9 font-mono"
              />
              <div className="flex gap-2">
                <Button type="submit" variant="destructive" disabled={resetting || resetPhrase.trim() !== "HAPUS"} className="flex-1">
                  {resetting ? "Mereset..." : "Hapus data"}
                </Button>
                <Button type="button" variant="outline" onClick={closeResetDialog} disabled={resetting}>Batal</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
