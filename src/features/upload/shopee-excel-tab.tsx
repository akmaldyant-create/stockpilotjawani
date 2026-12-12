"use client";

import { useState, useCallback } from "react";
import { FileSpreadsheet, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { parseFile, type ParseResult } from "@/lib/import-parser";
import { detectShopeeDateRange } from "@/lib/upload-date-range";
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
  const [step, setStep] = useState<UploadStep>("upload");
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<ShopeeUploadResult | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dateAutoDetected, setDateAutoDetected] = useState(false);
  const [previewData, setPreviewData] = useState<ShopeePreviewData | null>(null);

  const handleFile = useCallback(async (file: File) => {
    try {
      const parsed = await parseFile(file);
      if (parsed.detectedType !== "shopee") {
        toast.error(
          "Hanya file export pesanan Shopee yang didukung. Data Scalev dan Mengantar sudah tersinkronisasi otomatis.",
        );
        return;
      }
      const range = detectShopeeDateRange(parsed.rows);
      setDateFrom(range?.dateFrom ?? "");
      setDateTo(range?.dateTo ?? "");
      setDateAutoDetected(Boolean(range));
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
    if (file) void handleFile(file);
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void handleFile(file);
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
        void handleUpload();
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
    setDateAutoDetected(false);
    setPreviewData(null);
  }

  const canUpload = Boolean(parseResult && dateFrom && dateTo);
  const visibleHeaders = parseResult
    ? PREVIEW_HEADERS.filter((h) => parseResult.headers.includes(h))
    : [];

  return (
    <div className="space-y-4">
      {step === "upload" && (
        <div className="max-w-3xl space-y-3">
          <Card
            className={`border-2 border-dashed transition-colors cursor-pointer ${
              dragActive
                ? "border-primary bg-primary/5"
                : "border-border hover:border-primary/50"
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => document.getElementById("file-input")?.click()}
          >
            <CardContent className="flex flex-col items-center justify-center py-10 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <FileSpreadsheet className="h-6 w-6" />
              </div>
              <p className="text-[15px] font-semibold text-foreground mb-1">
                Unggah file export pesanan Shopee
              </p>
              <p className="text-xs text-muted-foreground mb-4">
                Tarik file ke sini atau pilih file CSV, XLS, atau XLSX dari Seller Centre
              </p>
              <Button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  document.getElementById("file-input")?.click();
                }}
              >
                Pilih File Excel Shopee
              </Button>
              <input
                id="file-input"
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={handleFileInput}
              />
            </CardContent>
          </Card>

          <details className="group rounded-xl border border-border/70 bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
            <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-foreground/80">
              <span>Cara kerja upload Excel Shopee</span>
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
            </summary>
            <ul className="mt-2 space-y-1 border-t border-border/50 pt-2">
              <li>• Pesanan non-batal dicatat ke Sales Shopee; data sales di rentang tanggal yang sama diganti.</li>
              <li>• Resi reguler berstatus Perlu Dikirim masuk ke antrian Scan Packing gudang.</li>
              <li>• Resi yang sudah terdaftar di Shopee Kilat otomatis memotong stok virtual dan mencatat HPP.</li>
            </ul>
          </details>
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
              <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                <p className="text-sm font-medium">Periode Data</p>
                {dateAutoDetected && (
                  <Badge variant="info" className="text-[10px] h-4 px-1.5">
                    Terdeteksi otomatis
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mb-3">
                Data sales Shopee di rentang tanggal ini akan <strong>dihapus dan diganti</strong> dengan data baru.
              </p>
              <div className="flex gap-3 items-center flex-wrap">
                <div>
                  <label className="text-xs text-muted-foreground">Dari</label>
                  <Input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setDateAutoDetected(false);
                    }}
                    className="h-9 w-44 text-sm mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground">Sampai</label>
                  <Input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setDateAutoDetected(false);
                    }}
                    className="h-9 w-44 text-sm mt-1"
                  />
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
                      {visibleHeaders.map((h) => (
                        <TableHead key={h}>{h}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {parseResult.rows.slice(0, 10).map((row, i) => (
                      <TableRow key={i}>
                        {visibleHeaders.map((h) => (
                          <TableCell key={h} className="max-w-[280px] truncate">
                            {row[h]}
                          </TableCell>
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
            void handleUpload();
          }}
          onReset={reset}
        />
      )}

      {step === "result" && result && (
        <ShopeeResultStep result={result} onReset={reset} />
      )}
    </div>
  );
}
