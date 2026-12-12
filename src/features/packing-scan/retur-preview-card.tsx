"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { AlertCircle, CheckCircle, Loader2, Plus, Trash2, Undo2 } from "lucide-react";
import { channelBadgeClass } from "./scan-feedback-card";

export interface ReturnItem {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  originalQty: number;
}

export interface ReturnPreview {
  resi: string;
  channel: string;
  warehouseId: string;
  warehouse: string;
  items: ReturnItem[];
  source: "pending_return" | "outbound" | "shopee_kilat_unsold" | "shopee_kilat_rts" | "manual";
}

export interface ProductSearchResult {
  id: string;
  sku: string;
  name: string;
}

const CHANNEL_LABELS: Record<string, string> = {
  mengantar: "Mengantar",
  shopee: "Shopee",
  shopee_kilat: "Shopee Kilat (RTS)",
  shopee_kilat_unsold: "Shopee Kilat (Tak Laku)",
  tiktok: "TikTok",
  scalev: "Scalev",
};

interface ReturPreviewCardProps {
  preview: ReturnPreview;
  condition: "GOOD" | "DAMAGED" | "DIFFERENT";
  notes: string;
  submitting: boolean;
  displayedItems: ReturnItem[];
  warehouses: { id: string; name: string }[];
  productSearch: string;
  productResults: ProductSearchResult[];
  searchLoading: boolean;
  onConditionChange: (c: "GOOD" | "DAMAGED" | "DIFFERENT") => void;
  onWarehouseChange: (id: string) => void;
  onChannelChange: (ch: string) => void;
  onQtyChange: (productId: string, qty: number) => void;
  onRemoveProduct: (productId: string) => void;
  onProductSearchChange: (q: string) => void;
  onAddProduct: (p: ProductSearchResult) => void;
  onNotesChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export function ReturPreviewCard({
  preview,
  condition,
  notes,
  submitting,
  displayedItems,
  warehouses,
  productSearch,
  productResults,
  searchLoading,
  onConditionChange,
  onWarehouseChange,
  onChannelChange,
  onQtyChange,
  onRemoveProduct,
  onProductSearchChange,
  onAddProduct,
  onNotesChange,
  onSubmit,
  onCancel,
}: ReturPreviewCardProps) {
  const canEditItems = preview.source === "manual" || condition === "DIFFERENT";
  const isLookupSource = preview.source !== "manual";

  return (
    <Card
      className={`rounded-xl ${
        preview.source === "manual"
          ? "border-warning-border bg-warning-muted/50"
          : "border-info-border bg-info-muted/50"
      }`}
    >
      <CardContent className="py-3 px-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Undo2 className={`h-4 w-4 ${preview.source === "manual" ? "text-warning" : "text-info"}`} />
          <span className="font-semibold text-foreground text-[13px]">
            {preview.source === "manual" ? "Retur Manual" : "Konfirmasi Retur"}
          </span>
          {preview.source === "pending_return" && (
            <Badge className="bg-warning-muted text-warning border border-warning-border text-[10px] px-1.5 py-0 h-4">
              RTS Mengantar
            </Badge>
          )}
          {preview.source === "shopee_kilat_unsold" && (
            <Badge className="bg-warning-muted text-warning border border-warning-border text-[10px] px-1.5 py-0 h-4">
              Kilat Tak Laku → Depok
            </Badge>
          )}
          {preview.source === "shopee_kilat_rts" && (
            <Badge className="bg-info-muted text-info border border-info-border text-[10px] px-1.5 py-0 h-4">
              RTS Shopee Kilat → Depok
            </Badge>
          )}
          {isLookupSource && (
            <Badge className={`${channelBadgeClass(preview.channel)} text-[10px] px-1.5 py-0 h-4`}>
              {CHANNEL_LABELS[preview.channel] ?? preview.channel}
            </Badge>
          )}
        </div>

        <div className="text-[12px]">
          <p>
            <span className="text-muted-foreground">Resi:</span>{" "}
            <span className="font-mono font-medium">{preview.resi}</span>
          </p>
          {preview.source === "manual" ? (
            <p className="text-[11px] text-warning mt-0.5">Resi tidak terdata. Isi gudang, channel, dan produk manual.</p>
          ) : (
            <p>
              <span className="text-muted-foreground">Gudang:</span> {preview.warehouse}
            </p>
          )}
        </div>

        {preview.source === "manual" && (
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <label className="text-xs text-muted-foreground">Gudang</label>
              {warehouses.length <= 1 ? (
                <div className="h-9 mt-0.5 px-3 flex items-center text-sm bg-muted/40 rounded-md border border-input">
                  {preview.warehouse || warehouses[0]?.name || "—"}
                </div>
              ) : (
                <Select value={preview.warehouseId} onValueChange={(v) => onWarehouseChange(v ?? "")}>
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
              <Select value={preview.channel} onValueChange={(v) => onChannelChange(v ?? "")}>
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
        )}

        {/* Kondisi barang */}
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            variant={condition === "GOOD" ? "default" : "outline"}
            size="sm"
            className={condition === "GOOD" ? "bg-success-solid text-white hover:bg-success-solid/85" : ""}
            onClick={() => onConditionChange("GOOD")}
          >
            <CheckCircle className="mr-1.5 h-3.5 w-3.5" />
            Baik (+stok)
          </Button>
          <Button
            type="button"
            variant={condition === "DAMAGED" ? "default" : "outline"}
            size="sm"
            className={condition === "DAMAGED" ? "bg-danger-solid text-white hover:bg-danger-solid/85" : ""}
            onClick={() => onConditionChange("DAMAGED")}
          >
            <AlertCircle className="mr-1.5 h-3.5 w-3.5" />
            Rusak (log saja)
          </Button>
          <Button
            type="button"
            variant={condition === "DIFFERENT" ? "default" : "outline"}
            size="sm"
            className={condition === "DIFFERENT" ? "bg-warning-solid text-white hover:bg-warning-solid/85" : ""}
            onClick={() => onConditionChange("DIFFERENT")}
          >
            <AlertCircle className="mr-1.5 h-3.5 w-3.5" />
            Beda (input SKU)
          </Button>
        </div>

        {condition === "DIFFERENT" && (
          <p className="text-[11px] text-warning bg-warning-muted/60 border border-warning-border rounded-md px-2 py-1.5">
            Barang yang balik beda dari resi. Input SKU + qty yang sebenarnya diterima — stok akan bertambah sesuai input.
          </p>
        )}

        {/* Daftar item */}
        <div className="space-y-2">
          {displayedItems.length === 0 && canEditItems && (
            <p className="text-xs text-muted-foreground italic">Belum ada produk. Cari & tambah produk di bawah.</p>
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
                  onChange={(e) => onQtyChange(item.productId, parseInt(e.target.value) || 0)}
                  className="w-16 h-8 text-center text-sm"
                />
                {canEditItems ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 text-danger"
                    onClick={() => onRemoveProduct(item.productId)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground tabular-nums">/ {item.originalQty}</span>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Pencarian produk saat manual atau DIFFERENT */}
        {canEditItems && (
          <div className="border-t pt-2 space-y-2">
            <label className="text-xs text-muted-foreground">
              {condition === "DIFFERENT" ? "Tambah SKU yang diterima" : "Tambah produk"}
            </label>
            <Input
              placeholder="Cari SKU atau nama produk..."
              value={productSearch}
              onChange={(e) => onProductSearchChange(e.target.value)}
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
                    type="button"
                    onClick={() => onAddProduct(p)}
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

        <textarea
          placeholder="Catatan (opsional)..."
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
          className="w-full text-sm border rounded-md p-2 min-h-[56px] bg-card"
        />

        <div className="flex gap-2 pt-1">
          <Button type="button" onClick={onSubmit} disabled={submitting} className="flex-1">
            {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />}
            {submitting ? "Menyimpan..." : "Simpan Retur"}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
            Batal
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
