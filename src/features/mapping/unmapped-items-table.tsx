"use client";

import { Check, CheckCircle2, EyeOff, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
  MappingChannel,
  PendingCount,
  ProductLite,
  StagedProduct,
  UnmappedItemRow,
} from "./types";

interface UnmappedItemsTableProps {
  channel: MappingChannel;
  items: UnmappedItemRow[];
  products: ProductLite[];
  pendingCounts: Record<string, PendingCount>;
  staged: Record<string, StagedProduct[]>;
  productSearch: Record<string, string>;
  qtyInputs: Record<string, number>;
  activeDropdown: string | null;
  saving: Record<string, boolean>;
  selectedKeys: Set<string>;
  ignoreBusy: boolean;
  onToggleSelect: (key: string) => void;
  onToggleAllVisible: (keys: string[], allSelected: boolean) => void;
  onClearSelection: () => void;
  onIgnoreItems: (items: IgnoreTargetItem[]) => void;
  onOpenAddDialog: (itemName: string) => void;
  onSearchChange: (itemName: string, value: string) => void;
  onActiveDropdownChange: (itemName: string | null) => void;
  onQtyChange: (itemName: string, qty: number) => void;
  onUpdateStagedQty: (itemName: string, productId: string, qty: number) => void;
  onSelectProduct: (itemName: string, product: ProductLite) => void;
  onUnstageProduct: (itemName: string, productId: string) => void;
  onSaveItem: (itemName: string) => void;
}

const EMPTY_COPY: Record<Exclude<MappingChannel, "shopee">, { title: string; subtitle: string }> = {
  scalev: {
    title: "Semua item Scalev aktif sudah ter-mapping",
    subtitle: "Klik Tarik closing hari ini atau Upload Scalev CSV untuk mengecek item baru.",
  },
  mengantar: {
    title: "Semua item dari data Mengantar sudah ter-mapping",
    subtitle: "Item baru akan muncul otomatis jika ada kiriman atau retur Mengantar yang belum dikenal.",
  },
  gudang: {
    title: "Semua SKU dari file gudang sudah ter-mapping",
    subtitle: "Upload laporan stok gudang di menu Upload Data jika ada kode SKU gudang baru.",
  },
};

export function UnmappedItemsTable({
  channel,
  items,
  products,
  pendingCounts,
  staged,
  productSearch,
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
  onQtyChange,
  onUpdateStagedQty,
  onSelectProduct,
  onUnstageProduct,
  onSaveItem,
}: UnmappedItemsTableProps) {
  if (items.length === 0) {
    const empty = EMPTY_COPY[channel === "shopee" ? "scalev" : channel];
    return (
      <Card className="border-border/60">
        <CardContent className="py-12 text-center">
          <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-success" />
          <p className="font-medium">{empty.title}</p>
          <p className="mt-1 text-sm text-muted-foreground">{empty.subtitle}</p>
        </CardContent>
      </Card>
    );
  }

  const isGudang = channel === "gudang";
  const itemHeader =
    channel === "gudang"
      ? "SKU dari File Gudang"
      : channel === "mengantar"
        ? "Nama Barang (Mengantar)"
        : "Nama Item Scalev";

  const visibleKeys = items.map((r) => r.itemName);
  const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selectedKeys.has(k));
  const someSelected = !allSelected && visibleKeys.some((k) => selectedKeys.has(k));
  const selectedTargets: IgnoreTargetItem[] = items
    .filter((r) => selectedKeys.has(r.itemName))
    .map((r) => ({
      key: r.itemName,
      itemName: r.itemName,
      pendingRows: pendingCounts[r.itemName.toLowerCase().trim()]?.rows ?? 0,
    }));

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
                    aria-label="Pilih semua item terlihat"
                    checked={allSelected}
                    ref={(el) => { if (el) el.indeterminate = someSelected; }}
                    onChange={() => onToggleAllVisible(visibleKeys, allSelected)}
                    className="h-4 w-4 cursor-pointer accent-primary"
                  />
                </TableHead>
                <TableHead className="sticky top-0 z-10 w-[40%] border-b bg-muted">{itemHeader}</TableHead>
                <TableHead className="sticky top-0 z-10 w-[38%] border-b bg-muted">Pilih Produk</TableHead>
                {!isGudang && (
                  <TableHead className="sticky top-0 z-10 w-[10%] border-b bg-muted">Qty/Order</TableHead>
                )}
                <TableHead className="sticky top-0 z-10 w-[12%] border-b bg-muted">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((row) => {
                const { itemName } = row;
                const isOpen = activeDropdown === itemName;
                const stagedItems = staged[itemName] ?? [];
                const pending = pendingCounts[itemName.toLowerCase().trim()];
                const urgency = urgencyMeta(row.urgency, pending?.rows ?? 0);
                const lastSeenLabel = formatMappingDate(row.lastSeen);

                return (
                  <TableRow key={itemName} className="hover:bg-muted/30">
                    <TableCell className="py-3 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${itemName}`}
                        checked={selectedKeys.has(itemName)}
                        onChange={() => onToggleSelect(itemName)}
                        className="mt-1 h-4 w-4 cursor-pointer accent-primary"
                      />
                    </TableCell>
                    <TableCell className="py-3 align-top text-sm font-medium">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-words">{itemName}</span>
                        <button
                          type="button"
                          onClick={() => onOpenAddDialog(itemName)}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary transition-colors hover:bg-primary/20"
                          title="Tambah produk baru di Stokin"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground font-normal">
                        <Badge variant={urgency.variant} title={urgency.hint}>
                          {urgency.label}
                        </Badge>
                        {pending && pending.rows > 0 && (
                          <Badge
                            variant="info"
                            title={`${pending.rows} row sales tertahan (total ${pending.totalQty} qty) — auto-import saat di-mapping`}
                          >
                            {pending.rows} order tertahan
                          </Badge>
                        )}
                        {lastSeenLabel && <span>Terakhir: {lastSeenLabel}</span>}
                        {typeof row.orderCount === "number" && row.orderCount > 0 && (
                          <span className="font-mono">· {row.orderCount}× muncul</span>
                        )}
                        {row.storeName && <span>· Toko: {row.storeName}</span>}
                        {row.scalevVariantUniqueId && (
                          <span className="font-mono text-[11px]" title={`Variant ID: ${row.scalevVariantUniqueId}`}>
                            · {row.scalevVariantUniqueId}
                          </span>
                        )}
                      </div>
                      {stagedItems.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {stagedItems.map((s) => (
                            <div key={s.productId} className="flex items-center gap-1.5 rounded border border-warning-border bg-warning-muted px-2 py-1 text-xs">
                              <span className="font-mono text-primary">{s.sku}</span>
                              <span className="truncate text-muted-foreground">{s.name}</span>
                              <Input
                                type="number"
                                min={1}
                                value={s.qtyPerOrder}
                                onChange={(e) => onUpdateStagedQty(itemName, s.productId, parseInt(e.target.value, 10) || 1)}
                                className="ml-auto h-6 w-14 text-center font-mono text-xs"
                                aria-label={`Qty untuk ${s.sku}`}
                              />
                              <button
                                type="button"
                                onClick={() => onUnstageProduct(itemName, s.productId)}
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
                    <TableCell className="py-3 align-top">
                      <div className="relative">
                        <Input
                          placeholder={isGudang ? "Ketik SKU Stokin (langsung tersimpan)..." : "Ketik SKU atau nama produk..."}
                          value={productSearch[itemName] ?? ""}
                          onChange={(e) => {
                            onSearchChange(itemName, e.target.value);
                            onActiveDropdownChange(itemName);
                          }}
                          onFocus={() => onActiveDropdownChange(itemName)}
                          onBlur={() => setTimeout(() => onActiveDropdownChange(null), 180)}
                          className="h-9 text-sm"
                        />
                        {isOpen && (
                          <div className="absolute z-50 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-border bg-card shadow-lg">
                            {products.length === 0 ? (
                              <div className="p-3 text-sm text-muted-foreground">Ketik untuk mencari produk…</div>
                            ) : (
                              products.map((p) => {
                                const alreadyStaged = stagedItems.some((s) => s.productId === p.id);
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => { if (!alreadyStaged) onSelectProduct(itemName, p); }}
                                    disabled={saving[itemName] || alreadyStaged}
                                    className={`flex w-full items-center gap-2 border-b border-border/30 px-3 py-2 text-left text-sm last:border-0 hover:bg-muted/50 ${alreadyStaged ? "opacity-40" : ""}`}
                                  >
                                    <span className="shrink-0 font-mono text-xs text-primary">{p.sku}</span>
                                    <span className="truncate text-muted-foreground">{p.name}</span>
                                    {alreadyStaged && <Check className="ml-auto h-3 w-3 shrink-0 text-success" />}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    </TableCell>
                    {!isGudang && (
                      <TableCell className="py-3 align-top">
                        <Input
                          type="number"
                          min={1}
                          value={qtyInputs[itemName] ?? 1}
                          onChange={(e) => onQtyChange(itemName, parseInt(e.target.value, 10) || 1)}
                          className="h-9 w-20 text-center font-mono text-sm"
                        />
                      </TableCell>
                    )}
                    <TableCell className="py-3 align-top">
                      <div className="flex flex-col gap-1.5">
                        {stagedItems.length > 0 && (
                          <Button
                            size="sm"
                            onClick={() => onSaveItem(itemName)}
                            disabled={saving[itemName]}
                            className="text-xs"
                          >
                            {saving[itemName] ? "..." : <><Check className="mr-1 h-3 w-3" />Simpan</>}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={ignoreBusy}
                          onClick={() =>
                            onIgnoreItems([{ key: itemName, itemName, pendingRows: pending?.rows ?? 0 }])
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
