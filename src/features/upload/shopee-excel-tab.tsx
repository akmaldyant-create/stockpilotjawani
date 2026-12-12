"use client";

import { useState, useCallback } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Upload, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { parseFile, type ParseResult } from "@/lib/import-parser";
import { canResetData } from "@/lib/roles";
import {
  ShopeeMappingStep,
  ShopeeResultStep,
  type ShopeePreviewData,
  type ShopeeUploadResult,
} from "./shopee-upload-steps";

type UploadStep = "upload" | "preview" | "mapping" | "result";

const PREVIEW_HEADERS = [
  "SKU Induk",
  "Nama Variasi",
  "Jumlah",
  "Status Pesanan",
  "No. Resi",
  "Waktu Pesanan Dibuat",
];

export function ShopeeExcelTab() {
  const { data: session } = useSession();
  const isOwner = canResetData(session?.user);
  const [step, setStep] = useState<UploadStep>("upload");
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<ShopeeUploadResult | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [previewData, setPreviewData] = useState<ShopeePreviewData | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetDialog, setResetDialog] = useState(false);
  const [resetPhrase, setResetPhrase] = useState("");

  const handleFile = useCallback(async (file: File) => {
    try {
      const parsed = await parseFile(file);
      if (parsed.detectedType !== "shopee") {
        toast.error(
          "Hanya file export pesanan Shopee yang didukung. Data Scalev dan Mengantar sudah tersinkronisasi otomatis.",
        );
        return;
      }
      setParseResult(parsed);
      setStep("preview");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membaca file");
    }
  }, []);

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = "";
  }

  async function handlePreview() {
    if (!parseResult) return;
    setUploading(true);
    try {
      const previewRows = parseResult.rows.map((row) => ({
        skuInduk: row["SKU Induk"] ?? "",
        namaVariasi: row["Nama Variasi"] ?? "",
        jumlah: row["Jumlah"] ?? "0",
        status: row["Status Pesanan"] ?? "",
      }));

      const res = await fetch("/api/upload/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "shopee", rows: previewRows }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Preview gagal");
        setUploading(false);
        return;
      }

      setPreviewData(data);
      if (data.unmatchedCount > 0) {
        setStep("mapping");
        toast.warning(`${data.unmatchedCount} produk belum termapping`);
      } else {
        setUploading(false);
        handleUpload();
        return;
      }
    } catch {
      toast.error("Preview gagal");
    }
    setUploading(false);
  }

  async function handleInlineMapping(itemName: string, productId: string) {
    try {
      const item = previewData?.unmatched.find((u) => u.itemName === itemName);
      const res = await fetch("/api/shopee-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skuInduk: item?.skuInduk,
          namaVariasi: item?.namaVariasi,
          productId,
        }),
      });
      if (!res.ok) throw new Error();
      setPreviewData((prev) =>
        prev
          ? {
              ...prev,
              unmatched: prev.unmatched.filter((u) => u.itemName !== itemName),
              unmatchedCount: prev.unmatchedCount - 1,
            }
          : null,
      );
      toast.success("Mapping disimpan");
    } catch {
      toast.error("Gagal menyimpan mapping");
    }
  }

  async function handleUpload() {
    if (!parseResult) return;
    setUploading(true);

    const payload = {
      dateFrom,
      dateTo,
      rows: parseResult.rows.map((row) => ({
        noPesanan: row["No. Pesanan"] ?? "",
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

    try {
      const res = await fetch("/api/upload/shopee", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Upload gagal");
        setUploading(false);
        return;
      }

      setResult(data);
      setStep("result");

      const parts: string[] = [];
      if (data.salesProcessed > 0) parts.push(`${data.salesProcessed} sales diproses`);
      if (data.pendingCreated > 0) parts.push(`${data.pendingCreated} resi masuk antrian packing`);
      if (data.kilatSettled > 0) parts.push(`${data.kilatSettled} Shopee Kilat terjual`);
      if ((data.unmappedCount ?? 0) > 0) {
        toast.warning(`${parts.join(" • ") || "Selesai"}, ${data.unmappedCount} belum termapping`);
      } else {
        toast.success(parts.join(" • ") || "Upload Shopee selesai");
      }
    } catch {
      toast.error("Upload gagal");
    }
    setUploading(false);
  }

  function reset() {
    setStep("upload");
    setParseResult(null);
    setResult(null);
    setDateFrom("");
    setDateTo("");
    setPreviewData(null);
  }

  async function submitResetSales() {
    if (resetPhrase.trim() !== "HAPUS") {
      toast.error("Ketik HAPUS untuk konfirmasi");
      return;
    }
    setResetting(true);
    try {
      const res = await fetch("/api/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sales", confirm: "HAPUS" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(data.message);
      setResetDialog(false);
      setResetPhrase("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reset gagal");
    }
    setResetting(false);
  }

  const canUpload = Boolean(parseResult && dateFrom && dateTo);
  const visibleHeaders = parseResult
    ? PREVIEW_HEADERS.filter((h) => parseResult.headers.includes(h))
    : [];

  return (
    <div className="space-y-4">
      {step === "upload" && (
        <div className="grid gap-4 md:grid-cols-2">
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
              <p className="font-medium mb-1">Drag & drop file pesanan Shopee atau klik untuk upload</p>
              <p className="text-sm text-muted-foreground">CSV, XLS, atau XLSX export Shopee</p>
              <input id="file-input" type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleFileInput} />
            </CardContent>
          </Card>

          <div className="space-y-3">
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="py-4 text-sm">
                <p className="font-medium text-primary mb-2">Otomatis Sales + Antrian Packing & Shopee Kilat</p>
                <ul className="text-xs text-muted-foreground space-y-1">
                  <li>• Semua pesanan non-batal dicatat ke <strong>Sales Shopee</strong></li>
                  <li>• Resi reguler <strong>Perlu Dikirim</strong> masuk antrian <strong>Scan Packing</strong></li>
                  <li>• Resi <strong>Shopee Kilat</strong> yang cocok otomatis memotong stok virtual + mencatat HPP</li>
                  <li>• Data sales Shopee lama di periode yang sama akan diganti</li>
                </ul>
              </CardContent>
            </Card>
            {isOwner && (
              <button
                onClick={() => { setResetPhrase(""); setResetDialog(true); }}
                disabled={resetting}
                className="flex items-center gap-1.5 text-xs text-danger hover:text-danger transition-colors mt-1"
              >
                <Trash2 className="h-3 w-3" />
                {resetting ? "Mereset..." : "Reset semua data sales"}
              </button>
            )}
          </div>
        </div>
      )}

      {step === "preview" && parseResult && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 flex-wrap">
            <Badge variant="secondary">{parseResult.rows.length} baris</Badge>
            <Badge className="bg-orange-muted text-orange hover:bg-opacity-100">Shopee Excel</Badge>
          </div>

          <Card className="border-border/60">
            <CardContent className="py-4">
              <p className="text-sm font-medium mb-2">Periode Data</p>
              <p className="text-xs text-muted-foreground mb-3">
                Data sales Shopee di periode ini akan <strong>dihapus dan diganti</strong> dengan data baru.
              </p>
              <div className="flex gap-3 items-center flex-wrap">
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

          <Card>
            <CardContent className="py-4">
              <p className="text-sm font-medium mb-3">Preview Data (10 baris pertama)</p>
              <div className="overflow-x-auto">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                  <TableHeader>
                    <TableRow>
                      {visibleHeaders.map((h) => <TableHead key={h}>{h}</TableHead>)}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {parseResult.rows.slice(0, 10).map((row, i) => (
                      <TableRow key={i}>
                        {visibleHeaders.map((h) => (
                          <TableCell key={h} className="max-w-[280px] truncate">{row[h]}</TableCell>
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

      {step === "mapping" && previewData && (
        <ShopeeMappingStep
          previewData={previewData}
          uploading={uploading}
          onInlineMapping={handleInlineMapping}
          onProceedUpload={() => {
            setStep("preview");
            handleUpload();
          }}
          onReset={reset}
        />
      )}

      {step === "result" && result && (
        <ShopeeResultStep result={result} onReset={reset} />
      )}

      {resetDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !resetting && setResetDialog(false)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold mb-1">Reset data sales</h3>
            <p className="text-[12px] text-muted-foreground mb-3">
              Tindakan ini menghapus semua data sales dan tidak bisa dibatalkan. Ketik HAPUS untuk melanjutkan.
            </p>
            <form onSubmit={(e) => { e.preventDefault(); submitResetSales(); }} className="space-y-3">
              <Input value={resetPhrase} onChange={(e) => setResetPhrase(e.target.value)} placeholder="HAPUS" autoComplete="off" autoFocus className="h-9 font-mono" />
              <div className="flex gap-2">
                <Button type="submit" variant="destructive" disabled={resetting || resetPhrase.trim() !== "HAPUS"} className="flex-1">
                  {resetting ? "Mereset..." : "Hapus data"}
                </Button>
                <Button type="button" variant="outline" onClick={() => setResetDialog(false)} disabled={resetting}>Batal</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
