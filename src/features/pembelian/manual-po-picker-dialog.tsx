"use client";

import React, { useMemo, useState } from "react";
import { CheckSquare, ShoppingCart, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { RopItem } from "./types";

interface ManualPoPickerDialogProps {
  ropData: RopItem[];
  onClose: () => void;
  onConfirm: (items: RopItem[]) => void;
}

export function ManualPoPickerDialog({ ropData, onClose, onConfirm }: ManualPoPickerDialogProps) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Map<string, number>>(new Map());

  const shown = useMemo(() => {
    const q = search.toLowerCase().trim();
    const filtered = q
      ? ropData.filter((r) => r.sku.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
      : ropData;
    return [...filtered]
      .sort((a, b) => {
        const aSelected = selected.has(a.productId) ? 0 : 1;
        const bSelected = selected.has(b.productId) ? 0 : 1;
        if (aSelected !== bSelected) return aSelected - bSelected;
        return a.sku.localeCompare(b.sku);
      })
      .slice(0, 50);
  }, [ropData, search, selected]);

  function handleConfirm() {
    if (selected.size === 0) {
      toast.error("Pilih minimal 1 produk");
      return;
    }
    const items: RopItem[] = [];
    for (const [productId, qty] of selected) {
      const rop = ropData.find((r) => r.productId === productId);
      if (rop) {
        items.push({
          ...rop,
          suggestedOrderQty: rop.orderQty,
          orderQty: qty,
          isManualPick: true,
        });
      }
    }
    if (items.length === 0) {
      toast.error("Produk tidak ditemukan");
      return;
    }
    onConfirm(items);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-2xl mx-4 p-6 max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-1">Buat PO Manual</h3>
        <p className="text-sm text-muted-foreground mb-3">Pilih produk yang ingin dibeli di luar saran otomatis</p>

        <SearchInput
          size="default"
          containerClassName="mb-3"
          autoFocus
          aria-label="Cari SKU atau nama produk"
          placeholder="Cari SKU atau nama produk"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
        />

        {selected.size > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {[...selected.entries()].map(([pid, qty]) => {
              const p = ropData.find((r) => r.productId === pid);
              if (!p) return null;
              return (
                <span key={pid} className="inline-flex items-center gap-1 bg-primary/10 text-primary text-xs px-2 py-1 rounded-full">
                  {p.sku} (x{qty})
                  <button
                    onClick={() => setSelected((prev) => { const next = new Map(prev); next.delete(pid); return next; })}
                    className="hover:text-danger"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto border border-border/40 rounded-lg">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-1.5">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="sticky top-0 z-10 bg-muted border-b w-8"></TableHead>
                <TableHead className="sticky top-0 z-10 bg-muted border-b">SKU</TableHead>
                <TableHead className="sticky top-0 z-10 bg-muted border-b">Produk</TableHead>
                <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Stok</TableHead>
                <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Saran ROP</TableHead>
                <TableHead className="sticky top-0 z-10 bg-muted border-b text-right w-20">Jumlah</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">Tidak ditemukan</TableCell>
                </TableRow>
              ) : (
                shown.map((r) => {
                  const isSelected = selected.has(r.productId);
                  return (
                    <TableRow
                      key={r.productId}
                      className={`cursor-pointer ${isSelected ? "bg-primary/5" : "hover:bg-muted/30"}`}
                      onClick={() => {
                        setSelected((prev) => {
                          const next = new Map(prev);
                          if (next.has(r.productId)) next.delete(r.productId);
                          else next.set(r.productId, Math.max(1, r.orderQty || 1));
                          return next;
                        });
                      }}
                    >
                      <TableCell className="text-center">
                        {isSelected ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4 text-muted-foreground" />}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-primary">{r.sku}</TableCell>
                      <TableCell>{r.name}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{r.totalStock}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {r.orderQty > 0 ? (
                          <span className="text-foreground">{r.orderQty}</span>
                        ) : (
                          <span className="text-danger">{r.pendingOnly ? "0 · PO-Only" : "0"}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        {isSelected && (
                          <Input
                            type="number"
                            min={1}
                            value={selected.get(r.productId) ?? 1}
                            onChange={(e) => {
                              const val = parseInt(e.target.value) || 1;
                              setSelected((prev) => { const next = new Map(prev); next.set(r.productId, val); return next; });
                            }}
                            className="h-7 w-16 text-sm text-right ml-auto"
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        <div className="flex gap-2 mt-4">
          <Button onClick={handleConfirm} disabled={selected.size === 0} className="flex-1">
            <ShoppingCart className="h-3.5 w-3.5 mr-1.5" />
            Lanjut — {selected.size} Produk
          </Button>
          <Button variant="outline" onClick={onClose}>Batal</Button>
        </div>
      </div>
    </div>
  );
}
