"use client";

import { Info, Pencil, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { GudangMapping, Mapping, MappingChannel } from "./types";

interface MappedItemsTableProps {
  channel: MappingChannel;
  gudangMappings: GudangMapping[];
  mappings: Mapping[];
  selectedItemNames: Set<string>;
  onToggleItemSelection: (itemName: string) => void;
  onToggleAllVisible: (visibleItemNames: string[], allSelected: boolean) => void;
  onClearSelection: () => void;
  onOpenBulkDialog: () => void;
  onEditGudang: (mapping: GudangMapping) => void;
  onRequestDeleteGudang: (id: string, gudangSku: string) => void;
  onEditMapping: (itemName: string, items: Mapping[]) => void;
  onRequestDeleteMapping: (id: string, itemName: string) => void;
}

export function MappedItemsTable({
  channel,
  gudangMappings,
  mappings,
  selectedItemNames,
  onToggleItemSelection,
  onToggleAllVisible,
  onClearSelection,
  onOpenBulkDialog,
  onEditGudang,
  onRequestDeleteGudang,
  onEditMapping,
  onRequestDeleteMapping,
}: MappedItemsTableProps) {
  const grouped = new Map<string, Mapping[]>();
  for (const m of mappings) {
    const existing = grouped.get(m.itemName);
    if (existing) existing.push(m);
    else grouped.set(m.itemName, [m]);
  }
  const visibleItemNames = [...grouped.keys()];
  const allSelected =
    visibleItemNames.length > 0 && visibleItemNames.every((n) => selectedItemNames.has(n));
  const someSelected = !allSelected && visibleItemNames.some((n) => selectedItemNames.has(n));

  return (
    <Card className="overflow-hidden border-border/60 py-0">
      <CardContent className="p-0">
        {channel === "mengantar" && (
          <div className="flex items-center gap-2 border-b border-info-border bg-info-muted px-4 py-2 text-xs text-info">
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>Daftar Sudah Mapping ini berbagi katalog yang sama dengan Scalev.</span>
          </div>
        )}
        {channel === "gudang" ? (
          gudangMappings.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">Belum ada mapping gudang</div>
          ) : (
            <div className="max-h-[600px] overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="sticky top-0 z-10 border-b bg-muted">SKU Gudang</TableHead>
                    <TableHead className="sticky top-0 z-10 border-b bg-muted">SKU Stokin</TableHead>
                    <TableHead className="sticky top-0 z-10 border-b bg-muted">Nama Produk</TableHead>
                    <TableHead className="sticky top-0 z-10 w-24 border-b bg-muted">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {gudangMappings.map((m) => (
                    <TableRow key={m.id} className="hover:bg-muted/30">
                      <TableCell className="font-mono text-xs text-warning">{m.gudangSku}</TableCell>
                      <TableCell className="font-mono text-xs text-primary">{m.product.sku}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{m.product.name}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onEditGudang(m)}
                            className="flex h-6 shrink-0 items-center justify-center gap-1 rounded-md bg-primary/10 px-2 text-xs text-primary transition-colors hover:bg-primary/20"
                            title="Edit mapping"
                          >
                            <Pencil className="h-3 w-3" />Edit
                          </button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onRequestDeleteGudang(m.id, m.gudangSku)}
                            className="text-danger hover:text-danger"
                            title="Hapus mapping"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )
        ) : mappings.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">Belum ada mapping tersimpan</div>
        ) : (
          <>
            {selectedItemNames.size > 0 && (
              <div className="flex items-center gap-3 border-b border-info-border bg-info-muted px-4 py-2.5">
                <span className="text-sm font-medium">{selectedItemNames.size} item dipilih</span>
                <Button size="sm" onClick={onOpenBulkDialog} className="gap-1 text-xs">
                  <Plus className="h-3 w-3" />Tambah SKU ke item terpilih
                </Button>
                <Button variant="ghost" size="sm" onClick={onClearSelection} className="ml-auto text-xs">
                  <X className="mr-1 h-3 w-3" />Batalkan pilihan
                </Button>
              </div>
            )}
            <div className="max-h-[600px] overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="sticky top-0 z-10 w-10 border-b bg-muted">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua item terlihat"
                        checked={allSelected}
                        ref={(el) => { if (el) el.indeterminate = someSelected; }}
                        onChange={() => onToggleAllVisible(visibleItemNames, allSelected)}
                        className="h-4 w-4 cursor-pointer accent-primary"
                      />
                    </TableHead>
                    <TableHead className="sticky top-0 z-10 border-b bg-muted">
                      {channel === "mengantar" ? "Nama Item (Scalev / Mengantar)" : "Nama Item Scalev"}
                    </TableHead>
                    <TableHead className="sticky top-0 z-10 border-b bg-muted">SKU</TableHead>
                    <TableHead className="sticky top-0 z-10 border-b bg-muted">Nama Produk</TableHead>
                    <TableHead className="sticky top-0 z-10 border-b bg-muted text-center">Qty/Order</TableHead>
                    <TableHead className="sticky top-0 z-10 w-16 border-b bg-muted">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...grouped.entries()].map(([itemName, items]) =>
                    items.map((m, idx) => (
                      <TableRow key={m.id} className="hover:bg-muted/30">
                        <TableCell className="align-top">
                          {idx === 0 && (
                            <input
                              type="checkbox"
                              aria-label={`Pilih ${itemName}`}
                              checked={selectedItemNames.has(itemName)}
                              onChange={() => onToggleItemSelection(itemName)}
                              className="h-4 w-4 cursor-pointer accent-primary"
                            />
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          {idx === 0 && (
                            <div className="flex flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>{m.itemName}</span>
                                {items.length > 1 && (
                                  <Badge variant="violet" className="text-[10px]">
                                    Bundle ({items.length})
                                  </Badge>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onEditMapping(itemName, items)}
                                  className="flex h-6 shrink-0 items-center justify-center gap-1 rounded-md bg-primary/10 px-2 text-xs text-primary transition-colors hover:bg-primary/20"
                                  title="Edit mapping"
                                >
                                  <Pencil className="h-3 w-3" />Edit
                                </button>
                              </div>
                              {m.scalevVariantUniqueId ? (
                                <span
                                  className="max-w-[20rem] truncate font-mono text-[10px] text-muted-foreground"
                                  title={m.scalevVariantUniqueId}
                                >
                                  {m.scalevVariantUniqueId}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-primary">{m.product.sku}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{m.product.name}</TableCell>
                        <TableCell className="text-center">
                          <Badge variant="secondary" className="font-mono">{m.qtyPerOrder}</Badge>
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onRequestDeleteMapping(m.id, m.itemName)}
                            className="text-danger hover:text-danger"
                            title="Hapus baris mapping"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    )),
                  )}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
