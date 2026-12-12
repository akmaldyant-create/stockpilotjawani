"use client";

import { useState, useCallback, useEffect } from "react";
import Link from "next/link";
import { FileText, CheckCircle, AlertTriangle, Loader2, ArrowRight, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  ShopeeMappingStep,
  type ShopeePreviewData,
} from "./shopee-upload-steps";
import {
  readShopeeKilatPdfFiles,
  type ReadPdfFilesOutcome,
} from "./shopee-kilat-pdf-reader";

type PdfStep = "upload" | "preview" | "mapping" | "result";

interface CommitResult {
  created: number;
  duplicates: number;
  unmappedCount: number;
}

interface KilatQueueSummary {
  pendingSend: number;
  inConsignment: number;
  agingWarning: number;
}

export function ShopeeKilatPdfTab() {
  const [step, setStep] = useState<PdfStep>("upload");
  const [dragActive, setDragActive] = useState(false);
  const [reading, setReading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [parsed, setParsed] = useState<ReadPdfFilesOutcome | null>(null);
  const [previewData, setPreviewData] = useState<ShopeePreviewData | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [queueSummary, setQueueSummary] = useState<KilatQueueSummary | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/packing-scan/shopee-kilat?status=PENDING_SEND&limit=1")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.stats) return;
        setQueueSummary({
          pendingSend: data.stats.pendingSend ?? 0,
          inConsignment: data.stats.inConsignment ?? 0,
          agingWarning: data.stats.agingWarning ?? 0,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [step]);

  const handleFiles = useCallback(async (fileList: FileList | File[]) => {
    const pdfs = Array.from(fileList).filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"),
    );
    if (pdfs.length === 0) {
      toast.error("Pilih file PDF resi Shopee Pengiriman Kilat (.pdf).");
      return;
    }

    setReading(true);
    try {
      const outcome = await readShopeeKilatPdfFiles(pdfs);
      if (outcome.rows.length === 0) {
        const firstReason = outcome.rejectedPages[0]?.reason ?? "Tidak ada resi Shopee Kilat yang terbaca";
        toast.error(firstReason);
        setReading(false);
        return;
      }
      setParsed(outcome);
      setStep("preview");
      if (outcome.rejectedPages.length > 0) {
        toast.warning(`${outcome.rejectedPages.length} halaman dilewati (bukan resi Kilat / tidak terbaca)`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membaca PDF");
    }
    setReading(false);
  }, []);

  async function commitRows() {
    if (!parsed) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/upload/shopee-kilat-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "commit", rows: parsed.rows }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Gagal menyimpan antrian PDF");
        setSubmitting(false);
        return;
      }
      setResult(data);
      setStep("result");
      toast.success(`${data.created} resi masuk antrian Kirim Shopee Kilat`);
    } catch {
      toast.error("Gagal menghubungi server");
    }
    setSubmitting(false);
  }

  async function handlePreviewAndCommit() {
    if (!parsed) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/upload/shopee-kilat-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "preview", rows: parsed.rows }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Preview gagal");
        setSubmitting(false);
        return;
      }
      if ((data.unmatchedCount ?? 0) > 0) {
        setPreviewData({
          ...data,
          skipped: data.duplicateCount ?? 0,
        });
        setStep("mapping");
        toast.warning(`${data.unmatchedCount} variasi produk belum termapping`);
        setSubmitting(false);
        return;
      }
    } catch {
      toast.error("Preview gagal");
      setSubmitting(false);
      return;
    }
    await commitRows();
  }

  async function handleInlineMapping(itemName: string, productId: string) {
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
    if (!res.ok) {
      toast.error("Gagal menyimpan mapping");
      return;
    }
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
  }

  function reset() {
    setStep("upload");
    setParsed(null);
    setPreviewData(null);
    setResult(null);
  }

  return (
    <div className="space-y-4">
      {step === "upload" && (
        <div className="max-w-3xl space-y-3">
          {queueSummary && (
            <div className="flex items-center justify-between gap-2 flex-wrap rounded-xl border border-border bg-card px-4 py-2.5 text-xs shadow-sm">
              <div className="flex items-center gap-3 flex-wrap text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Zap className="h-3.5 w-3.5 text-primary" />
                  <span className="font-mono tabular-nums">{queueSummary.pendingSend}</span> antrian kirim
                </span>
                <span>•</span>
                <span>
                  <strong className="font-mono tabular-nums text-foreground">{queueSummary.inConsignment}</strong> di Shopee Kilat
                </span>
                {queueSummary.agingWarning > 0 && (
                  <Badge variant="warning" className="text-[10px] h-5 px-1.5 tabular-nums">
                    {queueSummary.agingWarning} umur ≥ 21 hari
                  </Badge>
                )}
              </div>
              <Link
                href="/packing-scan/shopee-kilat"
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline underline-offset-4"
              >
                Buka Scan Shopee Kilat
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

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
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files.length > 0) void handleFiles(e.dataTransfer.files);
            }}
            onClick={() => document.getElementById("kilat-pdf-input")?.click()}
          >
            <CardContent className="flex flex-col items-center justify-center py-10 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                {reading ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : (
                  <FileText className="h-6 w-6" />
                )}
              </div>
              <p className="text-[15px] font-semibold text-foreground mb-1">
                {reading ? "Membaca file PDF resi..." : "Unggah PDF Resi Shopee Kilat"}
              </p>
              <p className="text-xs text-muted-foreground mb-4">
                Mendukung banyak file PDF sekaligus — resi reguler otomatis ditolak
              </p>
              <Button
                type="button"
                disabled={reading}
                onClick={(e) => {
                  e.stopPropagation();
                  document.getElementById("kilat-pdf-input")?.click();
                }}
              >
                {reading ? "Membaca PDF..." : "Pilih PDF Resi Shopee Kilat"}
              </Button>
              <input
                id="kilat-pdf-input"
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) void handleFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </CardContent>
          </Card>
        </div>
      )}

      {step === "preview" && parsed && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="secondary">{parsed.fileCount} file • {parsed.totalPages} halaman</Badge>
            <Badge className="bg-primary/10 text-primary">{parsed.rows.length} resi Kilat valid</Badge>
            {parsed.duplicateResis.length > 0 && (
              <Badge variant="outline">{parsed.duplicateResis.length} duplikat dilewati</Badge>
            )}
            {parsed.rejectedPages.length > 0 && (
              <Badge variant="warning">{parsed.rejectedPages.length} halaman bukan Kilat</Badge>
            )}
          </div>

          {parsed.rejectedPages.length > 0 && (
            <Card className="border-warning-border bg-warning-muted/40">
              <CardContent className="py-3 text-xs text-warning space-y-1">
                <p className="font-medium flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  Halaman dilewati ({parsed.rejectedPages.length}):
                </p>
                <p>
                  {parsed.rejectedPages
                    .slice(0, 5)
                    .map((p) => `Hal. ${p.pageNumber}: ${p.reason}`)
                    .join(" • ")}
                </p>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="py-4">
              <p className="text-sm font-medium mb-3">
                Preview Resi ({Math.min(15, parsed.rows.length)} dari {parsed.rows.length})
              </p>
              <div className="overflow-x-auto">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                  <TableHeader>
                    <TableRow>
                      <TableHead>No. Resi</TableHead>
                      <TableHead>No. Reservasi</TableHead>
                      <TableHead>SKU</TableHead>
                      <TableHead>Variasi</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {parsed.rows.slice(0, 15).map((r) => (
                      <TableRow key={r.resi}>
                        <TableCell className="font-mono text-xs">{r.resi}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{r.reservationNo ?? "—"}</TableCell>
                        <TableCell className="font-mono text-xs text-primary">{r.skuInduk}</TableCell>
                        <TableCell className="text-xs max-w-[240px] truncate">{r.namaVariasi}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{r.qty}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <div className="flex gap-3">
            <Button onClick={handlePreviewAndCommit} disabled={submitting}>
              {submitting ? "Memproses..." : `Simpan ${parsed.rows.length} Resi ke Antrian`}
            </Button>
            <Button variant="outline" onClick={reset} disabled={submitting}>Batal</Button>
          </div>
        </div>
      )}

      {step === "mapping" && previewData && (
        <ShopeeMappingStep
          previewData={previewData}
          uploading={submitting}
          onInlineMapping={handleInlineMapping}
          onProceedUpload={() => {
            void commitRows();
          }}
          onReset={reset}
        />
      )}

      {step === "result" && result && (
        <div className="space-y-4">
          <Card>
            <CardContent className="py-8 text-center space-y-3">
              <CheckCircle className="h-12 w-12 text-success mx-auto" />
              <p className="text-xl font-bold">PDF Resi Shopee Kilat Tersimpan</p>
              <div className="flex justify-center gap-4 text-sm flex-wrap">
                <span className="text-primary font-medium">{result.created} resi masuk antrian kirim</span>
                {result.duplicates > 0 && (
                  <span className="text-muted-foreground">{result.duplicates} resi sudah terdaftar</span>
                )}
                {result.unmappedCount > 0 && (
                  <span className="text-warning">{result.unmappedCount} belum termapping</span>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="flex gap-3 flex-wrap">
            <Link
              href="/packing-scan/shopee-kilat"
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              Lanjut ke Scan Kirim Shopee Kilat
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </Link>
            <Button variant="outline" onClick={reset}>Upload PDF Lain</Button>
          </div>
        </div>
      )}
    </div>
  );
}
