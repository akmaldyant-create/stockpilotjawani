"use client";

import { Check, Trash2, Upload, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  PendingCount,
  ProductLite,
  ShopeeStagedProduct,
  UnmatchedShopeeItem,
  WarehouseOption,
} from "./types";

interface ShopeeUnmappedTableProps {
  items: UnmatchedShopeeItem[];
  total: number;
  products: ProductLite[];
  warehouses: WarehouseOption[];
  pendingCounts: Record<string, PendingCount>;
  staged: Record<string, ShopeeStagedProduct[]>;
  productSearch: Record<string, string>;
  warehouseInputs: Record<string, string>;
  qtyInputs: Record<string, number>;
  activeDropdown: string | null;
  saving: Record<string, boolean>;
  onSearchChange: (key: string, value: string) => void;
  onActiveDropdownChange: (key: string | null) => void;
  onWarehouseChange: (key: string, value: string) => void;
  onQtyChange: (key: string, qty: number) => void;
  onStageProduct: (skuInduk: string, namaVariasi: string, product: ProductLite) => void;
  onUnstageProduct: (key: string, productId: string) => void;
  onCommit: (skuInduk: string, namaVariasi: string) => void;
  onDismiss: (skuInduk: string, namaVariasi: string) => void;
}

export function ShopeeUnmappedTable({
  items,
  total,
  products,
  warehouses,
  pendingCounts,
  staged,
  productSearch,
  warehouseInputs,
  qtyInputs,
  activeDropdown,
  saving,
  onSearchChange,
  onActiveDropdownChange,
  onWarehouseChange,
  onQtyChange,
  onStageProduct,
  onUnstageProduct,
  onCommit,
  onDismiss,
}: ShopeeUnmappedTableProps) {
  if (items.length === 0) {
    return (
      <Card className="border-border/60">
        <CardContent className="py-12 text-center">
          <Upload className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <p className="font-medium">Belum ada item Shopee yang perlu di-mapping</p>
          <p className="text-sm text-muted-foreground mt-1">
            Upload file Excel Shopee via Quick Upload untuk melihat item yang belum di-mapping
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-border/60">
      <CardHeader>
        <CardTitle className="text-base">
          Item Shopee Belum Mapping ({total.toLocaleString("id-ID")})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="max-h-[600px] min-h-[360px] overflow-auto rounded-md border border-border/40">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent bg-muted/30">
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU Induk</TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Variasi</TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Pilih Produk</TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-28">Gudang <span className="text-danger">*</span></TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-20">Qty</TableHead>
                <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-12">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const key = `${item.skuInduk}|${item.namaVariasi}`;
                const isOpen = activeDropdown === key;
                const stagedItems = staged[key] ?? [];
                const pendingKey = `${item.skuInduk.toLowerCase().trim()}|${item.namaVariasi.toLowerCase().trim()}`;
                const pending = pendingCounts[pendingKey];
                return (
                  <TableRow key={key} className="hover:bg-muted/30">
                    <TableCell className="font-mono text-xs text-primary align-top py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {item.skuInduk}
                        {pending && pending.rows > 0 && (
                          <Badge
                            className="bg-orange-muted text-orange hover:bg-orange-muted border-orange-border text-[10px]"
                            title={`${pending.rows} row pending — akan auto-import (total ${pending.totalQty} qty raw) saat item ini di-mapping`}
                          >
                            {pending.rows} pending
                          </Badge>
                        )}
                      </div>
                      {stagedItems.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {stagedItems.map((s) => (
                            <div key={s.productId} className="flex items-center gap-1.5 text-xs bg-warning-muted border border-warning-border rounded px-2 py-1">
                              <span className="font-mono text-primary">{s.sku}</span>
                              <span className="text-muted-foreground truncate">{s.name}</span>
                              <Badge variant="outline" className="text-[10px] shrink-0">{s.warehouseName ?? "Saat scan"}</Badge>
                              <Badge variant="secondary" className="text-[10px] ml-auto shrink-0">x{s.qtyPerOrder}</Badge>
                              <button onClick={() => onUnstageProduct(key, s.productId)} className="text-danger/70 hover:text-danger shrink-0">
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm align-top py-3">{item.namaVariasi || "-"}</TableCell>
                    <TableCell className="align-top py-3">
                      <div className="relative">
                        <Input
                          placeholder="Ketik SKU atau nama produk..."
                          value={productSearch[key] ?? ""}
                          onChange={(e) => { onSearchChange(key, e.target.value); onActiveDropdownChange(key); }}
                          onFocus={() => onActiveDropdownChange(key)}
                          onBlur={() => setTimeout(() => onActiveDropdownChange(null), 200)}
                          className="h-9 text-sm"
                        />
                        {isOpen && (
                          <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-auto">
                            {products.length === 0 ? (
                              <div className="p-3 text-sm text-muted-foreground">Tidak ditemukan</div>
                            ) : products.map((p) => {
                              const alreadyStaged = stagedItems.some((s) => s.productId === p.id);
                              return (
                                <button
                                  key={p.id}
                                  className={`w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/30 last:border-0 ${alreadyStaged ? "opacity-40" : ""}`}
                                  onClick={() => { if (!alreadyStaged) onStageProduct(item.skuInduk, item.namaVariasi, p); }}
                                  disabled={saving[key] || alreadyStaged}
                                >
                                  <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                                  <span className="truncate text-muted-foreground">{p.name}</span>
                                  {alreadyStaged && <Check className="h-3 w-3 text-success ml-auto shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="align-top py-3">
                      <Select
                        value={warehouseInputs[key] ?? "__scan__"}
                        onValueChange={(v) => onWarehouseChange(key, v ?? "__scan__")}
                      >
                        <SelectTrigger className="h-9 w-28 text-xs" title="Kosongkan kalau gudang mengikuti akun yang men-scan">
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
                    <TableCell className="align-top py-3">
                      <Input
                        type="number"
                        min={1}
                        value={qtyInputs[key] ?? 1}
                        onChange={(e) => onQtyChange(key, parseInt(e.target.value) || 1)}
                        className="h-9 w-16 text-sm text-center"
                      />
                    </TableCell>
                    <TableCell className="align-top py-3">
                      <div className="flex flex-col gap-1">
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
                          onClick={() => onDismiss(item.skuInduk, item.namaVariasi)}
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
