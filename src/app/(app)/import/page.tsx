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
import { Upload, FileSpreadsheet, CheckCircle, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { parseFile, type ParseResult } from "@/lib/import-parser";

type ImportStep = "upload" | "preview" | "result";

interface ImportResult {
  created: number;
  skipped: number;
  errors: string[];
}

export default function ImportPage() {
  const [step, setStep] = useState<ImportStep>("upload");
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleFile = useCallback(async (file: File) => {
    try {
      const parsed = await parseFile(file);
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
  }

  async function handleImport() {
    if (!parseResult) return;
    setUploading(true);

    const rows = parseResult.rows.map((row) => {
      const mapped: Record<string, string> = {};
      for (const [key, value] of Object.entries(row)) {
        mapped[key.toLowerCase().trim()] = value;
      }
      return mapped;
    });

    try {
      const res = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || "Import gagal");
        setUploading(false);
        return;
      }

      setResult(data);
      setStep("result");
      toast.success(`${data.created} produk berhasil diimport`);
    } catch {
      toast.error("Import gagal");
    }
    setUploading(false);
  }

  function reset() {
    setStep("upload");
    setParseResult(null);
    setResult(null);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Import Produk</h1>
        <p className="text-[12px] text-muted-foreground mt-0.5">Import produk baru dari file CSV atau Excel</p>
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
            onClick={() => document.getElementById("import-input")?.click()}
          >
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Upload className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="font-medium mb-1">Drag & drop file atau klik untuk upload</p>
              <p className="text-sm text-muted-foreground">CSV, XLS, atau XLSX</p>
              <input
                id="import-input"
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={handleFileInput}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4" />
                Format yang Diharapkan
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              <code className="block bg-muted p-2 rounded text-xs">
                sku, name, category, unit, stock_kediri, stock_bogor, stock_depok<br />
                SKU-001, Widget A, Elektronik, pcs, 100, 50, 75<br />
                SKU-002, Widget B, Elektronik, pcs, 200, 0, 30
              </code>
              <p className="mt-2">
                Kolom wajib: <strong>sku</strong>, <strong>name</strong>
              </p>
              <p>Kolom opsional: category, unit, description, stock per gudang</p>
            </CardContent>
          </Card>
        </div>
      )}

      {step === "preview" && parseResult && (
        <div className="space-y-4">
          <Badge variant="secondary">
            {parseResult.rows.length} baris ditemukan
          </Badge>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Preview Data (10 baris pertama)</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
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
            <Button onClick={handleImport} disabled={uploading}>
              {uploading
                ? "Mengimport..."
                : `Import ${parseResult.rows.length} produk`}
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
              <p className="text-xl font-bold">Import Selesai</p>
              <div className="flex justify-center gap-4 text-sm">
                <span className="text-green-600">
                  {result.created} produk dibuat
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
          <Button onClick={reset}>Import Lagi</Button>
        </div>
      )}
    </div>
  );
}
