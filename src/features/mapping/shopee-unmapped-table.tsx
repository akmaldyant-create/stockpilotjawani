"use client";

import { Check, CheckCircle2, EyeOff, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMappingDate, urgencyMeta } from "./format-meta";
import type { IgnoreTargetItem } from "./use-unmapped-ignore";
import {
  PendingCount,
  ProductLite,
  ShopeeStagedProduct,
  UnmatchedShopeeItem,
  WarehouseOption,
} from "./types";

interface ShopeeUnmappedTableProps {
  items: UnmatchedShopeeItem[];
  products: ProductLite[];
  warehouses: WarehouseOption[];
  pendingCounts: Record<string, PendingCount>;
  staged: Record<string, ShopeeStagedProduct[]>;
  productSearch: Record<string, string>;
  warehouseInputs: Record<string, string>;
  qtyInputs: Record<string, number>;
  activeDropdown: string | null;
  saving: Record<string, boolean>;
  selectedKeys: Set<string>;
  ignoreBusy: boolean;
  onToggleSelect: (key: string) => void;
  onToggleAllVisible: (keys: string[], allSelected: boolean) => void;
  onClearSelection: () => void;
  onIgnoreItems: (items: IgnoreTargetItem[]) => void;
  onOpenAddDialog: (label: string) => void;
  onSearchChange: (key: string, value: string) => void;
  onActiveDropdownChange: (key: string | null) => void;
  onWarehouseChange: (key: string, value: string) => void;
  onQtyChange: (key: string, qty: number) => void;
  onUpdateStagedQty: (key: string, productId: string, qty: number) => void;
  onStageProduct: (skuInduk: string, namaVariasi: string, product: ProductLite) => void;
  onUnstageProduct: (key: string, productId: string) => void;
  onCommit: (skuInduk: string, namaVariasi: string) => void;
}

export function ShopeeUnmappedTable({
  items,
  products,
  warehouses,
  pendingCounts,
  staged,
  productSearch,
  warehouseInputs,
  qtyInputs,
  activeDropdown,
  saving,
  selectedKeys,
  ignoreBusy,
  onToggleSelect,
  onToggleAllVisible,
  onClearSelection,
  onIgnoreItems,
  onOpenAddDialog,
  onSearchChange,
  onActiveDropdownChange,
  onWarehouseChange,
  onQtyChange,
  onUpdateStagedQty,
  onStageProduct,
  onUnstageProduct,
  onCommit,
}: ShopeeUnmappedTableProps) {
  if (items.length === 0) {
    return (
      <Card className="border-border/60">
        <CardContent className="py-12 text-center">
          <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-success" />
          <p className="font-medium">Semua item Shopee sudah ter-mapping</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload file Excel Shopee di menu Upload Data jika ada produk atau variasi baru.
          </p>
        </CardContent>
      </Card>
    );
  }

  const visibleKeys = items.map((i) => `${i.skuInduk}|${i.namaVariasi}`);
  const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selectedKeys.has(k));
  const someSelected = !allSelected && visibleKeys.some((k) => selectedKeys.has(k));
  const selectedTargets: IgnoreTargetItem[] = items
    .filter((i) => selectedKeys.has(`${i.skuInduk}|${i.namaVariasi}`))
    .map((i) => {
      const pendingKey = `${i.skuInduk.toLowerCase().trim()}|${i.namaVariasi.toLowerCase().trim()}`;
      return {
        key: `${i.skuInduk}|${i.namaVariasi}`,
        skuInduk: i.skuInduk,
        namaVariasi: i.namaVariasi,
        pendingRows: pendingCounts[pendingKey]?.rows ?? 0,
      };
    });

  return (
    <Card className="overflow-hidden border-border/60 py-0">
      <CardContent className="p-0">
        {selectedTargets.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-info-border bg-info-muted px-4 py-2.5">
            <span className="text-sm font-medium">{selectedTargets.length} item dipilih</span>
            <Button
              size="sm"
              variant="outline"
              disabled={ignoreBusy}
              onClick={() => onIgnoreItems(selectedTargets)}
              className="gap-1.5 text-xs"
            >
              <EyeOff className="h-3.5 w-3.5" />
              Abaikan terpilih
            </Button>
            <Button variant="ghost" size="sm" onClick={onClearSelection} className="ml-auto text-xs">
              <X className="mr-1 h-3 w-3" />
              Batalkan pilihan
            </Button>
          </div>
        )}
        <div className="min-h-[360px] max-h-[600px] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="sticky top-0 z-10 w-10 border-b bg-muted">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua item Shopee terlihat"
                    checked={allSelected}
                    ref={(el) => { if (el) el.indeterminate = someSelected; }}
                    onChange={() => onToggleAllVisible(visibleKeys, allSelected)}
                    className="h-4 w-4 cursor-pointer accent-primary"
                  />
                </TableHead>
                <TableHead className="sticky top-0 z-10 border-b bg-muted">SKU Induk</TableHead>
                <TableHead className="sticky top-0 z-10 border-b bg-muted">Nama Variasi</TableHead>
                <TableHead className="sticky top-0 z-10 border-b bg-muted">Pilih Produk</TableHead>
                <TableHead className="sticky top-0 z-10 w-32 border-b bg-muted">Gudang (Opsional)</TableHead>
                <TableHead className="sticky top-0 z-10 w-20 border-b bg-muted">Qty</TableHead>
                <TableHead className="sticky top-0 z-10 w-24 border-b bg-muted">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const key = `${item.skuInduk}|${item.namaVariasi}`;
                const isOpen = activeDropdown === key;
                const stagedItems = staged[key] ?? [];
                const pendingKey = `${item.skuInduk.toLowerCase().trim()}|${item.namaVariasi.toLowerCase().trim()}`;
                const pending = pendingCounts[pendingKey];
                const urgency = urgencyMeta(item.urgency, pending?.rows ?? 0);
                const lastSeenLabel = formatMappingDate(item.lastSeen);
                const addLabel = item.namaVariasi ? `${item.skuInduk} - ${item.namaVariasi}` : item.skuInduk;

                return (
                  <TableRow key={key} className="hover:bg-muted/30">
                    <TableCell className="py-3 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${item.skuInduk}`}
                        checked={selectedKeys.has(key)}
                        onChange={() => onToggleSelect(key)}
                        className="mt-1 h-4 w-4 cursor-pointer accent-primary"
                      />
                    </TableCell>
                    <TableCell className="py-3 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-medium text-primary">{item.skuInduk}</span>
                        <button
                          type="button"
                          onClick={() => onOpenAddDialog(addLabel)}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary transition-colors hover:bg-primary/20"
                          title="Tambah produk baru di Stokin"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <Badge variant={urgency.variant} title={urgency.hint}>
                          {urgency.label}
                        </Badge>
                        {pending && pending.rows > 0 && (
                          <Badge
                            variant="warning"
                            title={`${pending.rows} order Shopee tertahan (total ${pending.totalQty} qty) — auto-import saat di-mapping`}
                          >
                            {pending.rows} order tertahan
                          </Badge>
                        )}
                        {lastSeenLabel && <span>{lastSeenLabel}</span>}
                        {typeof item.orderCount === "number" && item.orderCount > 0 && (
                          <span className="font-mono">· {item.orderCount}×</span>
                        )}
                      </div>
                      {stagedItems.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {stagedItems.map((s) => (
                            <div key={s.productId} className="flex items-center gap-1.5 rounded border border-warning-border bg-warning-muted px-2 py-1 text-xs">
                              <span className="font-mono text-primary">{s.sku}</span>
                              <span className="truncate text-muted-foreground">{s.name}</span>
                              <Badge variant="outline" className="shrink-0 text-[10px]">
                                {s.warehouseName ?? "Saat scan"}
                              </Badge>
                              <Input
                                type="number"
                                min={1}
                                value={s.qtyPerOrder}
                                onChange={(e) => onUpdateStagedQty(key, s.productId, parseInt(e.target.value, 10) || 1)}
                                className="ml-auto h-6 w-14 text-center font-mono text-xs"
                                aria-label={`Qty untuk ${s.sku}`}
                              />
                              <button
                                type="button"
                                onClick={() => onUnstageProduct(key, s.productId)}
                                className="shrink-0 text-danger/70 hover:text-danger"
                                title="Hapus dari pilihan"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="py-3 align-top text-sm">{item.namaVariasi || "-"}</TableCell>
                    <TableCell className="py-3 align-top">
                      <div className="relative">
                        <Input
                          placeholder="Ketik SKU atau nama produk..."
                          value={productSearch[key] ?? ""}
                          onChange={(e) => { onSearchChange(key, e.target.value); onActiveDropdownChange(key); }}
                          onFocus={() => onActiveDropdownChange(key)}
                          onBlur={() => setTimeout(() => onActiveDropdownChange(null), 180)}
                          className="h-9 text-sm"
                        />
                        {isOpen && (
                          <div className="absolute z-50 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-border bg-card shadow-lg">
                            {products.length === 0 ? (
                              <div className="p-3 text-sm text-muted-foreground">Ketik untuk mencari produk…</div>
                            ) : products.map((p) => {
                              const alreadyStaged = stagedItems.some((s) => s.productId === p.id);
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => { if (!alreadyStaged) onStageProduct(item.skuInduk, item.namaVariasi, p); }}
                                  disabled={saving[key] || alreadyStaged}
                                  className={`flex w-full items-center gap-2 border-b border-border/30 px-3 py-2 text-left text-sm last:border-0 hover:bg-muted/50 ${alreadyStaged ? "opacity-40" : ""}`}
                                >
                                  <span className="shrink-0 font-mono text-xs text-primary">{p.sku}</span>
                                  <span className="truncate text-muted-foreground">{p.name}</span>
                                  {alreadyStaged && <Check className="ml-auto h-3 w-3 shrink-0 text-success" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="py-3 align-top">
                      <Select
                        value={warehouseInputs[key] ?? "__scan__"}
                        onValueChange={(v) => onWarehouseChange(key, v ?? "__scan__")}
                      >
                        <SelectTrigger className="h-9 w-32 text-xs" title="Kosongkan bila gudang mengikuti akun yang men-scan">
                          <SelectValue placeholder="Saat scan">
                            {warehouseInputs[key] && warehouseInputs[key] !== "__scan__"
                              ? warehouses.find((w) => w.id === warehouseInputs[key])?.name
                              : "Saat scan"}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__scan__">Saat scan</SelectItem>
                          {warehouses.map((wh) => <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="py-3 align-top">
                      <Input
                        type="number"
                        min={1}
                        value={qtyInputs[key] ?? 1}
                        onChange={(e) => onQtyChange(key, parseInt(e.target.value, 10) || 1)}
                        className="h-9 w-16 text-center font-mono text-sm"
                      />
                    </TableCell>
                    <TableCell className="py-3 align-top">
                      <div className="flex flex-col gap-1.5">
                        {stagedItems.length > 0 && (
                          <Button
                            size="sm"
                            onClick={() => onCommit(item.skuInduk, item.namaVariasi)}
                            disabled={saving[key]}
                            className="text-xs"
                          >
                            {saving[key] ? "..." : <><Check className="mr-1 h-3 w-3" />Simpan</>}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={ignoreBusy}
                          onClick={() =>
                            onIgnoreItems([{
                              key,
                              skuInduk: item.skuInduk,
                              namaVariasi: item.namaVariasi,
                              pendingRows: pending?.rows ?? 0,
                            }])
                          }
                          title="Abaikan item ini (pindahkan ke tab Diabaikan)"
                          className="justify-start gap-1 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <EyeOff className="h-3.5 w-3.5" />
                          Abaikan
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
