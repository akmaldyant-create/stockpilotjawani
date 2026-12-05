"use client";

import { Pencil, Trash2 } from "lucide-react";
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
import { ShopeeMapping } from "./types";

interface ShopeeMappedTableProps {
  mappings: ShopeeMapping[];
  onEdit: (skuInduk: string, namaVariasi: string, items: ShopeeMapping[]) => void;
  onRequestDelete: (id: string, skuInduk: string, namaVariasi: string) => void;
}

export function ShopeeMappedTable({
  mappings,
  onEdit,
  onRequestDelete,
}: ShopeeMappedTableProps) {
  const grouped = new Map<string, ShopeeMapping[]>();
  for (const m of mappings) {
    const key = `${m.skuInduk}|${m.namaVariasi}`;
    const existing = grouped.get(key);
    if (existing) existing.push(m);
    else grouped.set(key, [m]);
  }

  return (
    <Card className="overflow-hidden border-border/60 py-0">
      <CardContent className="p-0">
        {mappings.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">Belum ada mapping Shopee</div>
        ) : (
          <div className="max-h-[600px] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="sticky top-0 z-10 border-b bg-muted">SKU Induk</TableHead>
                  <TableHead className="sticky top-0 z-10 border-b bg-muted">Nama Variasi</TableHead>
                  <TableHead className="sticky top-0 z-10 border-b bg-muted">Gudang</TableHead>
                  <TableHead className="sticky top-0 z-10 border-b bg-muted">SKU Stokin</TableHead>
                  <TableHead className="sticky top-0 z-10 border-b bg-muted">Nama Produk</TableHead>
                  <TableHead className="sticky top-0 z-10 border-b bg-muted text-center">Qty</TableHead>
                  <TableHead className="sticky top-0 z-10 w-16 border-b bg-muted">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...grouped.entries()].map(([, items]) =>
                  items.map((m, idx) => (
                    <TableRow key={m.id} className="hover:bg-muted/30">
                      <TableCell className="font-mono text-xs text-orange">
                        {idx === 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{m.skuInduk}</span>
                            {items.length > 1 && (
                              <Badge variant="violet" className="text-[10px]">
                                Bundle ({items.length})
                              </Badge>
                            )}
                            <button
                              type="button"
                              onClick={() => onEdit(m.skuInduk, m.namaVariasi, items)}
                              className="flex h-6 shrink-0 items-center justify-center gap-1 rounded-md bg-primary/10 px-2 text-xs text-primary transition-colors hover:bg-primary/20"
                              title="Edit mapping"
                            >
                              <Pencil className="h-3 w-3" />Edit
                            </button>
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">{idx === 0 ? (m.namaVariasi || "-") : ""}</TableCell>
                      <TableCell className="text-sm">
                        {idx === 0 ? (m.warehouse?.name ?? <span className="text-muted-foreground">Saat scan</span>) : ""}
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
                          onClick={() => onRequestDelete(m.id, m.skuInduk, m.namaVariasi)}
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
        )}
      </CardContent>
    </Card>
  );
}
