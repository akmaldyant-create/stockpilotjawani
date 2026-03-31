"use client";

import { useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Upload, FileSpreadsheet, CheckCircle, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { parseFile, type ParseResult, type UploadDataType } from "@/lib/import-parser";

type UploadStep = "upload" | "preview" | "result";

interface UploadResult {
  processed: number;
  skipped: number;
  errors: string[];
}

export default function QuickUploadPage() {
  const [step, setStep] = useState<UploadStep>("upload");
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [dataType, setDataType] = useState<UploadDataType>("unknown");
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleFile = useCallback(async (file: File) => {
    try {
      const parsed = await parseFile(file);
      setParseResult(parsed);
      setDataType(parsed.detectedType);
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
  }

  async function handleUpload() {
    if (!parseResult || dataType === "unknown") return;
    setUploading(true);

    const endpoint =
      dataType === "sales" ? "/api/upload/sales" : "/api/upload/stock";

    // Map headers to expected format
    const rows = parseResult.rows.map((row) => {
      const mapped: Record<string, string> = {};
      for (const [key, value] of Object.entries(row)) {
        const lower = key.toLowerCase().trim();
        mapped[lower] = value;
        // Normalize common header variations
        if (lower === "kode" || lower === "kode_produk" || lower === "product_code")
          mapped["sku"] = value;
        if (lower === "qty_sold" || lower === "qty_terjual" || lower === "jumlah_terjual")
          mapped["quantity"] = value;
        if (lower === "tanggal" || lower === "tgl")
          mapped["date"] = value;
        if (lower === "stok_kediri") mapped["stock_kediri"] = value;
        if (lower === "stok_bogor") mapped["stock_bogor"] = value;
        if (lower === "stok_depok") mapped["stock_depok"] = value;
      }
      return mapped;
    });

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || "Upload gagal");
        setUploading(false);
        return;
      }

      setResult(data);
      setStep("result");
      toast.success(`${data.processed} baris berhasil diproses`);
    } catch {
      toast.error("Upload gagal");
    }
    setUploading(false);
  }

  function reset() {
    setStep("upload");
    setParseResult(null);
    setDataType("unknown");
    setResult(null);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Quick Upload</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Upload data sales atau stok harian dari spreadsheet</p>
      </div>

      {step === "upload" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card
            className={`border-2 border-dashed transition-colors cursor-pointer ${
              dragActive ? "border-primary bg-primary/5" : "border-border"
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => document.getElementById("file-input")?.click()}
          >
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Upload className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="font-medium mb-1">Drag & drop file atau klik untuk upload</p>
              <p className="text-sm text-muted-foreground">CSV, XLS, atau XLSX</p>
              <input
                id="file-input"
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={handleFileInput}
              />
            </CardContent>
          </Card>

          <div className="space-y-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4" />
                  Format Sales Data
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                <code className="block bg-muted p-2 rounded text-xs">
                  sku, qty_sold, date<br />
                  SKU-001, 10, 2026-03-31<br />
                  SKU-002, 5, 2026-03-31
                </code>
                <p className="mt-2">Kolom date opsional (default: hari ini)</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4" />
                  Format Stock Data
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                <code className="block bg-muted p-2 rounded text-xs">
                  sku, stock_kediri, stock_bogor, stock_depok<br />
                  SKU-001, 100, 50, 75<br />
                  SKU-002, 200, 0, 30
                </code>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {step === "preview" && parseResult && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Badge variant="secondary">
              {parseResult.rows.length} baris
            </Badge>
            <Select
              value={dataType}
              onValueChange={(v) => setDataType(v as UploadDataType)}
            >
              <SelectTrigger className="w-[200px]">
                <SelectValue placeholder="Pilih tipe data" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sales">Data Sales</SelectItem>
                <SelectItem value="stock">Data Stok</SelectItem>
              </SelectContent>
            </Select>
            {dataType !== "unknown" && (
              <Badge className="bg-green-600">
                Terdeteksi: {dataType === "sales" ? "Sales" : "Stok"}
              </Badge>
            )}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Preview Data (10 baris pertama)</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {parseResult.headers.map((h) => (
                      <TableHead key={h}>{h}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {parseResult.rows.slice(0, 10).map((row, i) => (
                    <TableRow key={i}>
                      {parseResult.headers.map((h) => (
                        <TableCell key={h}>{row[h]}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="flex gap-3">
            <Button
              onClick={handleUpload}
              disabled={uploading || dataType === "unknown"}
            >
              {uploading
                ? "Mengupload..."
                : `Upload ${parseResult.rows.length} baris`}
            </Button>
            <Button variant="outline" onClick={reset}>
              Batal
            </Button>
          </div>
        </div>
      )}

      {step === "result" && result && (
        <div className="space-y-4">
          <Card>
            <CardContent className="py-8 text-center space-y-3">
              <CheckCircle className="h-12 w-12 text-green-600 mx-auto" />
              <p className="text-xl font-bold">Upload Selesai</p>
              <div className="flex justify-center gap-4 text-sm">
                <span className="text-green-600">
                  {result.processed} berhasil
                </span>
                {result.skipped > 0 && (
                  <span className="text-yellow-600">
                    {result.skipped} dilewati
                  </span>
                )}
              </div>
              {result.errors.length > 0 && (
                <div className="text-left max-w-md mx-auto mt-4">
                  <p className="text-sm font-medium flex items-center gap-1 text-yellow-600 mb-2">
                    <AlertCircle className="h-4 w-4" />
                    Peringatan:
                  </p>
                  <ul className="text-xs text-muted-foreground space-y-1 max-h-32 overflow-y-auto">
                    {result.errors.slice(0, 20).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                    {result.errors.length > 20 && (
                      <li>...dan {result.errors.length - 20} error lainnya</li>
                    )}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
          <Button onClick={reset}>Upload Lagi</Button>
        </div>
      )}
    </div>
  );
}
