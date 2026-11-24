"use client";

import { Pencil, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  total: number;
  gudangMappings: GudangMapping[];
  mappings: Mapping[];
  selectedItemNames: Set<string>;
  onToggleItemSelection: (itemName: string) => void;
  onToggleAllVisible: (visibleItemNames: string[], allSelected: boolean) => void;
  onClearSelection: () => void;
  onOpenBulkDialog: () => void;
  onEditGudang: (id: string, gudangSku: string) => void;
  onDeleteGudang: (id: string, gudangSku: string) => void;
  onEditMapping: (itemName: string) => void;
  onDeleteMapping: (id: string, itemName: string) => void;
}

export function MappedItemsTable({
  channel,
  total,
  gudangMappings,
  mappings,
  selectedItemNames,
  onToggleItemSelection,
  onToggleAllVisible,
  onClearSelection,
  onOpenBulkDialog,
  onEditGudang,
  onDeleteGudang,
  onEditMapping,
  onDeleteMapping,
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
    <Card className="border-border/60">
      <CardHeader>
        <CardTitle className="text-base">
          Mapping Tersimpan ({total.toLocaleString("id-ID")} grup)
        </CardTitle>
      </CardHeader>
      <CardContent>
        {channel === "gudang" ? (
          gudangMappings.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">Belum ada mapping gudang</div>
          ) : (
            <div className="max-h-[600px] overflow-auto rounded-md border border-border/40">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                <TableHeader>
                  <TableRow className="hover:bg-transparent bg-muted/30">
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU Gudang</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU StockPilot</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Produk</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-16">Aksi</TableHead>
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
                            onClick={() => onEditGudang(m.id, m.gudangSku)}
                            className="shrink-0 flex items-center justify-center h-6 px-2 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-xs gap-1"
                            title="Edit mapping"
                          >
                            <Pencil className="h-3 w-3" />Edit
                          </button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onDeleteGudang(m.id, m.gudangSku)}
                            className="text-danger hover:text-danger"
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
              <div className="mb-3 flex items-center gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2">
                <span className="text-sm font-medium">{selectedItemNames.size} item dipilih</span>
                <Button size="sm" onClick={onOpenBulkDialog} className="text-xs gap-1">
                  <Plus className="h-3 w-3" />Tambah SKU ke item terpilih
                </Button>
                <Button variant="ghost" size="sm" onClick={onClearSelection} className="text-xs ml-auto">
                  <X className="h-3 w-3 mr-1" />Batalkan pilihan
                </Button>
              </div>
            )}
            <div className="max-h-[600px] overflow-auto rounded-md border border-border/40">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                <TableHeader>
                  <TableRow className="hover:bg-transparent bg-muted/30">
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-10">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua item terlihat"
                        checked={allSelected}
                        ref={(el) => { if (el) el.indeterminate = someSelected; }}
                        onChange={() => onToggleAllVisible(visibleItemNames, allSelected)}
                        className="h-4 w-4 cursor-pointer accent-primary"
                      />
                    </TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Item Name (Scalev)</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Produk</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-center">Qty/Order</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-16">Aksi</TableHead>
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
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>{m.itemName}</span>
                                {items.length > 1 && (
                                  <Badge className="bg-violet-muted text-violet border-violet-border text-[10px]">
                                    Bundle ({items.length})
                                  </Badge>
                                )}
                                <button
                                  onClick={() => onEditMapping(itemName)}
                                  className="shrink-0 flex items-center justify-center h-6 px-2 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-xs gap-1"
                                  title="Edit mapping"
                                >
                                  <Pencil className="h-3 w-3" />Edit
                                </button>
                              </div>
                              {m.scalevVariantUniqueId ? (
                                <span
                                  className="font-mono text-[10px] text-muted-foreground truncate max-w-[20rem]"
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
                          <Badge variant="secondary">{m.qtyPerOrder}</Badge>
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onDeleteMapping(m.id, m.itemName)}
                            className="text-danger hover:text-danger"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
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
