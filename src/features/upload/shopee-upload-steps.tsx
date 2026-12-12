"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

export interface ShopeePreviewData {
  totalRows: number;
  skipped: number;
  matched: { sku: string; name: string; itemName: string; qty: number }[];
  unmatched: { itemName: string; qty: number; skuInduk?: string; namaVariasi?: string }[];
  matchedCount: number;
  unmatchedCount: number;
  products: { id: string; sku: string; name: string }[];
}

export interface ShopeeUploadResult {
  salesProcessed?: number;
  pendingCreated?: number;
  pendingSkipped?: number;
  kilatSettled?: number;
  kilatAlreadySold?: number;
  kilatNotYetSent?: number;
  kilatShortStock?: string[];
  skipped?: number;
  deleted?: number;
  unmappedCount?: number;
  matched?: Record<string, string>;
}

export function ShopeeMappingStep({
  previewData,
  uploading,
  onInlineMapping,
  onProceedUpload,
  onReset,
}: {
  previewData: ShopeePreviewData;
  uploading: boolean;
  onInlineMapping: (itemName: string, productId: string) => Promise<void>;
  onProceedUpload: () => void;
  onReset: () => void;
}) {
  const [mappingSearch, setMappingSearch] = useState<Record<string, string>>({});
  const [mappingDropdown, setMappingDropdown] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="py-6">
          <div className="flex items-center gap-4 mb-4">
            <div className="flex-1">
              <p className="text-lg font-bold">Preview Upload Shopee</p>
              <p className="text-sm text-muted-foreground">
                {previewData.matchedCount} produk matched •{" "}
                <span className="text-warning font-medium">
                  {previewData.unmatchedCount} belum termapping
                </span>
              </p>
            </div>
            <Badge variant="secondary">{previewData.totalRows} baris valid</Badge>
          </div>

          {previewData.matched.length > 0 && (
            <div className="mb-4">
              <p className="text-sm font-medium text-primary mb-2">
                Produk Matched ({previewData.matchedCount})
              </p>
              <div className="max-h-40 overflow-auto rounded-md border border-border/40">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">SKU</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Nama</TableHead>
                      <TableHead className="text-right sticky top-0 z-10 bg-muted border-b">Qty</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previewData.matched.map((m) => (
                      <TableRow key={m.sku}>
                        <TableCell className="font-mono text-xs text-primary py-1.5">{m.sku}</TableCell>
                        <TableCell className="text-sm py-1.5">{m.name}</TableCell>
                        <TableCell className="text-right font-semibold py-1.5">
                          {m.qty.toLocaleString()}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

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
                        ? previewData.products
                            .filter(
                              (p) =>
                                p.sku.toLowerCase().includes(searchVal.toLowerCase()) ||
                                p.name.toLowerCase().includes(searchVal.toLowerCase()),
                            )
                            .slice(0, 15)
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
                                onChange={(e) => {
                                  setMappingSearch((s) => ({ ...s, [item.itemName]: e.target.value }));
                                  setMappingDropdown(item.itemName);
                                }}
                                onFocus={() => setMappingDropdown(item.itemName)}
                                onBlur={() => setTimeout(() => setMappingDropdown(null), 200)}
                              />
                              {isOpen && (
                                <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-40 overflow-auto">
                                  {filteredProducts.length === 0 ? (
                                    <div className="p-2 text-xs text-muted-foreground">Tidak ditemukan</div>
                                  ) : (
                                    filteredProducts.map((p) => (
                                      <button
                                        key={p.id}
                                        className="w-full text-left px-2 py-1.5 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/20 last:border-0"
                                        onClick={async () => {
                                          await onInlineMapping(item.itemName, p.id);
                                          setMappingDropdown(null);
                                          setMappingSearch((s) => {
                                            const next = { ...s };
                                            delete next[item.itemName];
                                            return next;
                                          });
                                        }}
                                      >
                                        <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                                        <span className="truncate text-muted-foreground text-xs">{p.name}</span>
                                      </button>
                                    ))
                                  )}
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
        <Button onClick={onProceedUpload} disabled={uploading}>
          {uploading
            ? "Mengupload..."
            : previewData.unmatchedCount > 0
              ? `Lanjut Upload (skip ${previewData.unmatchedCount} unmapped)`
              : `Upload ${previewData.totalRows} baris`}
        </Button>
        <Button variant="outline" onClick={onReset}>Batal</Button>
      </div>
    </div>
  );
}

export function ShopeeResultStep({
  result,
  onReset,
}: {
  result: ShopeeUploadResult;
  onReset: () => void;
}) {
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="py-8 text-center space-y-3">
          <CheckCircle className="h-12 w-12 text-success mx-auto" />
          <p className="text-xl font-bold">Upload Shopee Selesai</p>
          <div className="flex justify-center gap-4 text-sm flex-wrap">
            {(result.salesProcessed ?? 0) > 0 && (
              <span className="text-success">{result.salesProcessed} sales diproses</span>
            )}
            {(result.pendingCreated ?? 0) > 0 && (
              <span className="text-violet">{result.pendingCreated} antrian packing</span>
            )}
            {(result.kilatSettled ?? 0) > 0 && (
              <span className="text-primary font-medium">{result.kilatSettled} Shopee Kilat terjual</span>
            )}
            {(result.kilatAlreadySold ?? 0) > 0 && (
              <span className="text-muted-foreground">{result.kilatAlreadySold} Kilat sudah tercatat</span>
            )}
            {(result.kilatNotYetSent ?? 0) > 0 && (
              <span className="text-warning">{result.kilatNotYetSent} Kilat belum scan kirim</span>
            )}
            {(result.pendingSkipped ?? 0) > 0 && (
              <span className="text-muted-foreground">{result.pendingSkipped} resi sudah ada</span>
            )}
            {(result.deleted ?? 0) > 0 && (
              <span className="text-info">{result.deleted} sales lama dihapus</span>
            )}
            {(result.skipped ?? 0) > 0 && (
              <span className="text-warning">{result.skipped} dilewati</span>
            )}
            {(result.unmappedCount ?? 0) > 0 && (
              <span className="text-warning">{result.unmappedCount} belum termapping</span>
            )}
          </div>

          {(result.kilatShortStock?.length ?? 0) > 0 && (
            <div className="max-w-lg mx-auto rounded-md border border-warning-border bg-warning-muted/40 p-2.5 text-left text-xs text-warning">
              <p className="font-medium mb-1">
                {result.kilatShortStock!.length} resi Shopee Kilat gagal dipotong karena saldo virtual kurang:
              </p>
              <p className="font-mono break-all">{result.kilatShortStock!.join(", ")}</p>
            </div>
          )}

          {result.matched && Object.keys(result.matched).length > 0 && (
            <div className="text-left max-w-lg mx-auto mt-4">
              <p className="text-sm font-medium text-primary mb-2">
                Produk matched ({Object.keys(result.matched).length}):
              </p>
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
        </CardContent>
      </Card>

      <Button onClick={onReset}>Upload Lagi</Button>
    </div>
  );
}
