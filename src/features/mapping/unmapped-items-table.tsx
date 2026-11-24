"use client";

import { Check, Plus, Trash2, Upload, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  MappingChannel,
  PendingCount,
  ProductLite,
  StagedProduct,
} from "./types";

interface UnmappedItemsTableProps {
  channel: MappingChannel;
  items: string[];
  total: number;
  products: ProductLite[];
  variantIds: Record<string, string | null>;
  pendingCounts: Record<string, PendingCount>;
  staged: Record<string, StagedProduct[]>;
  productSearch: Record<string, string>;
  qtyInputs: Record<string, number>;
  activeDropdown: string | null;
  saving: Record<string, boolean>;
  onOpenAddDialog: (itemName: string) => void;
  onSearchChange: (itemName: string, value: string) => void;
  onActiveDropdownChange: (itemName: string | null) => void;
  onQtyChange: (itemName: string, qty: number) => void;
  onSelectProduct: (itemName: string, product: ProductLite) => void;
  onUnstageProduct: (itemName: string, productId: string) => void;
  onSaveItem: (itemName: string) => void;
  onDismissItem: (itemName: string) => void;
}

export function UnmappedItemsTable({
  channel,
  items,
  total,
  products,
  variantIds,
  pendingCounts,
  staged,
  productSearch,
  qtyInputs,
  activeDropdown,
  saving,
  onOpenAddDialog,
  onSearchChange,
  onActiveDropdownChange,
  onQtyChange,
  onSelectProduct,
  onUnstageProduct,
  onSaveItem,
  onDismissItem,
}: UnmappedItemsTableProps) {
  if (items.length === 0) {
    return (
      <Card className="border-border/60">
        <CardContent className="py-12 text-center">
          <Upload className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <p className="font-medium">Belum ada item yang perlu di-mapping</p>
          <p className="text-sm text-muted-foreground mt-1">
            Upload file CSV dari Scalev untuk melihat item yang belum di-mapping
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-border/60">
      <CardHeader>
        <CardTitle className="text-base">
          Item Belum Mapping ({total.toLocaleString("id-ID")})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="max-h-[600px] min-h-[360px] overflow-auto rounded-md border border-border/40">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent bg-muted/30">
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[40%]">
                  {channel === "gudang" ? "SKU Gudang" : "Item Name (Scalev)"}
                </TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[40%]">Pilih Produk</TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[12%]">Qty/Order</TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[8%]">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((itemName) => {
                const isOpen = activeDropdown === itemName;
                const stagedItems = staged[itemName] ?? [];
                const variantId = variantIds[itemName];
                const pending = pendingCounts[itemName.toLowerCase().trim()];

                return (
                  <TableRow key={itemName} className="hover:bg-muted/30">
                    <TableCell className="font-medium text-sm align-top py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>{itemName}</span>
                        <button
                          onClick={() => onOpenAddDialog(itemName)}
                          className="shrink-0 flex items-center justify-center h-6 w-6 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                          title="Tambah SKU baru"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        {variantId ? (
                          <Badge
                            variant="outline"
                            className="font-mono text-[10px] max-w-[14rem] truncate"
                            title={`Scalev variant ID: ${variantId}`}
                          >
                            {variantId}
                          </Badge>
                        ) : null}
                        {pending && pending.rows > 0 && (
                          <Badge
                            className="bg-info-muted text-info hover:bg-info-muted border-info-border text-[10px]"
                            title={`${pending.rows} row sales pending — akan auto-import (total ${pending.totalQty} qty raw) saat item ini di-mapping`}
                          >
                            📦 {pending.rows} pending
                          </Badge>
                        )}
                      </div>
                      {stagedItems.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {stagedItems.map((s) => (
                            <div key={s.productId} className="flex items-center gap-1.5 text-xs bg-warning-muted border border-warning-border rounded px-2 py-1">
                              <span className="font-mono text-primary">{s.sku}</span>
                              <span className="text-muted-foreground truncate">{s.name}</span>
                              <Badge variant="secondary" className="text-[10px] ml-auto shrink-0">×{s.qtyPerOrder}</Badge>
                              <button onClick={() => onUnstageProduct(itemName, s.productId)} className="text-danger/70 hover:text-danger shrink-0">
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="align-top py-3">
                      <div className="relative">
                        <Input
                          placeholder="Ketik SKU atau nama produk..."
                          value={productSearch[itemName] ?? ""}
                          onChange={(e) => {
                            onSearchChange(itemName, e.target.value);
                            onActiveDropdownChange(itemName);
                          }}
                          onFocus={() => onActiveDropdownChange(itemName)}
                          onBlur={() => setTimeout(() => onActiveDropdownChange(null), 200)}
                          className="h-9 text-sm"
                        />
                        {isOpen && (
                          <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-auto">
                            {products.length === 0 ? (
                              <div className="p-3 text-sm text-muted-foreground">Tidak ditemukan</div>
                            ) : (
                              products.map((p) => {
                                const alreadyStaged = stagedItems.some((s) => s.productId === p.id);
                                return (
                                  <button
                                    key={p.id}
                                    className={`w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/30 last:border-0 ${alreadyStaged ? "opacity-40" : ""}`}
                                    onClick={() => {
                                      if (alreadyStaged) return;
                                      onSelectProduct(itemName, p);
                                    }}
                                    disabled={saving[itemName] || alreadyStaged}
                                  >
                                    <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                                    <span className="truncate text-muted-foreground">{p.name}</span>
                                    {alreadyStaged && <Check className="h-3 w-3 text-success ml-auto shrink-0" />}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="align-top py-3">
                      <Input
                        type="number"
                        min={1}
                        value={qtyInputs[itemName] ?? 1}
                        onChange={(e) => onQtyChange(itemName, parseInt(e.target.value) || 1)}
                        className="h-9 w-20 text-sm text-center"
                      />
                    </TableCell>
                    <TableCell className="align-top py-3">
                      <div className="flex flex-col gap-1">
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
                          onClick={() => onDismissItem(itemName)}
                          className="text-muted-foreground"
                        >
                          <X className="h-4 w-4" />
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
