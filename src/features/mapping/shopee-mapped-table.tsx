"use client";

import { Pencil, Trash2 } from "lucide-react";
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
import { ShopeeMapping } from "./types";

interface ShopeeMappedTableProps {
  mappings: ShopeeMapping[];
  total: number;
  onEdit: (id: string, skuInduk: string, namaVariasi: string) => void;
  onDelete: (id: string, skuInduk: string, namaVariasi: string) => void;
}

export function ShopeeMappedTable({
  mappings,
  total,
  onEdit,
  onDelete,
}: ShopeeMappedTableProps) {
  const grouped = new Map<string, ShopeeMapping[]>();
  for (const m of mappings) {
    const key = `${m.skuInduk}|${m.namaVariasi}`;
    const existing = grouped.get(key);
    if (existing) existing.push(m);
    else grouped.set(key, [m]);
  }

  return (
    <Card className="border-border/60">
      <CardHeader>
        <CardTitle className="text-base">
          Shopee Mapping Tersimpan ({total.toLocaleString("id-ID")} grup)
        </CardTitle>
      </CardHeader>
      <CardContent>
        {mappings.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">Belum ada mapping Shopee</div>
        ) : (
          <div className="max-h-[600px] overflow-auto rounded-md border border-border/40">
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
              <TableHeader>
                <TableRow className="hover:bg-transparent bg-muted/30">
                  <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU Induk</TableHead>
                  <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Variasi</TableHead>
                  <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Gudang</TableHead>
                  <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU StockPilot</TableHead>
                  <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Produk</TableHead>
                  <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-center">Qty</TableHead>
                  <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-16">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...grouped.entries()].map(([, items]) =>
                  items.map((m, idx) => (
                    <TableRow key={m.id} className="hover:bg-muted/30">
                      <TableCell className="font-mono text-xs text-orange">
                        {idx === 0 && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{m.skuInduk}</span>
                            {items.length > 1 && (
                              <Badge className="bg-violet-muted text-violet border-violet-border text-[10px]">
                                Bundle ({items.length})
                              </Badge>
                            )}
                            <button
                              onClick={() => onEdit(m.id, m.skuInduk, m.namaVariasi)}
                              className="shrink-0 flex items-center justify-center h-6 px-2 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-xs gap-1"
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
                      <TableCell className="text-center"><Badge variant="secondary">{m.qtyPerOrder}</Badge></TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onDelete(m.id, m.skuInduk, m.namaVariasi)}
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
        )}
      </CardContent>
    </Card>
  );
}
