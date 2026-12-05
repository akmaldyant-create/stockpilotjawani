"use client";

import { Archive, RotateCcw, X } from "lucide-react";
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
import { formatMappingDate } from "./format-meta";
import type { IgnoreTargetItem } from "./use-unmapped-ignore";
import type { MappingChannel, UnmappedItemRow, UnmatchedShopeeItem } from "./types";

interface IgnoredItemsTableProps {
  channel: MappingChannel;
  items: UnmappedItemRow[];
  shopeeItems: UnmatchedShopeeItem[];
  selectedKeys: Set<string>;
  busy: boolean;
  onToggleSelect: (key: string) => void;
  onToggleAllVisible: (keys: string[], allSelected: boolean) => void;
  onClearSelection: () => void;
  onRestoreItems: (items: IgnoreTargetItem[]) => void;
}

export function IgnoredItemsTable({
  channel,
  items,
  shopeeItems,
  selectedKeys,
  busy,
  onToggleSelect,
  onToggleAllVisible,
  onClearSelection,
  onRestoreItems,
}: IgnoredItemsTableProps) {
  const isShopee = channel === "shopee";
  const rows = isShopee
    ? shopeeItems.map((s) => ({
        key: `${s.skuInduk}|${s.namaVariasi}`,
        label: s.skuInduk,
        subLabel: s.namaVariasi || "-",
        lastSeen: s.lastSeen,
        ignoredAt: s.ignoredAt,
        orderCount: s.orderCount,
        storeName: null as string | null,
        target: { key: `${s.skuInduk}|${s.namaVariasi}`, skuInduk: s.skuInduk, namaVariasi: s.namaVariasi, pendingRows: 0 },
      }))
    : items.map((r) => ({
        key: r.itemName,
        label: r.itemName,
        subLabel: null as string | null,
        lastSeen: r.lastSeen,
        ignoredAt: r.ignoredAt,
        orderCount: r.orderCount,
        storeName: r.storeName ?? null,
        target: { key: r.itemName, itemName: r.itemName, pendingRows: 0 },
      }));

  if (rows.length === 0) {
    return (
      <Card className="border-border/60">
        <CardContent className="py-12 text-center">
          <Archive className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
          <p className="font-medium">Belum ada item yang diabaikan</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Item lama atau data salah kolom yang diabaikan akan tersimpan di sini dan bisa dipulihkan kapan saja.
          </p>
        </CardContent>
      </Card>
    );
  }

  const visibleKeys = rows.map((r) => r.key);
  const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selectedKeys.has(k));
  const someSelected = !allSelected && visibleKeys.some((k) => selectedKeys.has(k));
  const selectedTargets = rows.filter((r) => selectedKeys.has(r.key)).map((r) => r.target);

  return (
    <Card className="overflow-hidden border-border/60 py-0">
      <CardContent className="p-0">
        {selectedTargets.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-info-border bg-info-muted px-4 py-2.5">
            <span className="text-sm font-medium">{selectedTargets.length} item dipilih</span>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onRestoreItems(selectedTargets)}
              className="gap-1.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Pulihkan terpilih
            </Button>
            <Button variant="ghost" size="sm" onClick={onClearSelection} className="ml-auto text-xs">
              <X className="mr-1 h-3 w-3" />
              Batalkan pilihan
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
                    aria-label="Pilih semua item diabaikan"
                    checked={allSelected}
                    ref={(el) => { if (el) el.indeterminate = someSelected; }}
                    onChange={() => onToggleAllVisible(visibleKeys, allSelected)}
                    className="h-4 w-4 cursor-pointer accent-primary"
                  />
                </TableHead>
                <TableHead className="sticky top-0 z-10 border-b bg-muted">
                  {isShopee ? "SKU Induk & Variasi" : "Nama Item"}
                </TableHead>
                <TableHead className="sticky top-0 z-10 border-b bg-muted">Info Terakhir</TableHead>
                <TableHead className="sticky top-0 z-10 w-32 border-b bg-muted">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const lastSeenLabel = formatMappingDate(row.lastSeen);
                const ignoredLabel = formatMappingDate(row.ignoredAt);
                return (
                  <TableRow key={row.key} className="hover:bg-muted/30">
                    <TableCell className="py-3 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${row.label}`}
                        checked={selectedKeys.has(row.key)}
                        onChange={() => onToggleSelect(row.key)}
                        className="mt-0.5 h-4 w-4 cursor-pointer accent-primary"
                      />
                    </TableCell>
                    <TableCell className="py-3 text-sm font-medium">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={isShopee ? "font-mono text-xs text-primary" : "break-words"}>
                          {row.label}
                        </span>
                        {row.subLabel && <span className="text-muted-foreground">{row.subLabel}</span>}
                        <Badge variant="neutral">Diabaikan</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="py-3 text-xs text-muted-foreground">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {ignoredLabel && <span>Diarsipkan: {ignoredLabel}</span>}
                        {lastSeenLabel && <span>· Terakhir muncul: {lastSeenLabel}</span>}
                        {typeof row.orderCount === "number" && row.orderCount > 0 && (
                          <span className="font-mono">· {row.orderCount}×</span>
                        )}
                        {row.storeName && <span>· {row.storeName}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => onRestoreItems([row.target])}
                        className="gap-1.5 text-xs"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Pulihkan
                      </Button>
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
