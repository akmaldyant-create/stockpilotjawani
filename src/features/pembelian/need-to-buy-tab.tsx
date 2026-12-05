"use client";

import React, { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, ShoppingBag } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRp } from "@/lib/format";
import { RopItem } from "./types";

export interface SupplierRopGroup {
  supplierId: string | null;
  supplierName: string;
  items: RopItem[];
}

interface NeedToBuyTabProps {
  hasItems: boolean;
  groups: SupplierRopGroup[];
  selected: Set<string>;
  hppMap: Record<string, number>;
  showCost: boolean;
  onToggleSelect: (productId: string) => void;
  onToggleSelectGroup: (items: RopItem[]) => void;
  onBuyGroup: (items: RopItem[], supplierId: string | null) => void;
}

const fmt = new Intl.NumberFormat("id-ID");

export function NeedToBuyTab({
  hasItems,
  groups,
  selected,
  hppMap,
  showCost,
  onToggleSelect,
  onToggleSelectGroup,
  onBuyGroup,
}: NeedToBuyTabProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  function toggleCollapse(groupKey: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }

  if (!hasItems) {
    return (
      <Card className="shrink-0">
        <CardContent className="py-12 text-center text-[13px] text-muted-foreground">
          Semua stok tercukupi — belum ada barang yang perlu dibeli.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="shrink-0 overflow-hidden py-0">
      <CardContent className="min-w-0 overflow-x-auto p-0">
        <Table className="table-fixed min-w-[720px] [&_th]:h-9 [&_th]:px-2.5 [&_td]:px-2.5 [&_td]:py-2.5">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="sticky top-0 z-10 w-10 border-b bg-muted" />
              <TableHead className="sticky top-0 z-10 border-b bg-muted">Produk</TableHead>
              <TableHead className="sticky top-0 z-10 w-24 border-b bg-muted text-right">
                Stok
              </TableHead>
              <TableHead className="sticky top-0 z-10 w-28 border-b bg-muted text-right">
                <InfoTip
                  tip="Rata-rata penjualan harian 30 hari terakhir (minggu terakhir diberi bobot lebih besar)."
                  className="cursor-help"
                >
                  <span>Terjual/Hari</span>
                </InfoTip>
              </TableHead>
              <TableHead className="sticky top-0 z-10 w-40 border-b bg-muted text-right">
                <InfoTip
                  tip="Jumlah barang yang sudah masuk PO berjalan atau sedang menunggu persetujuan."
                  className="cursor-help"
                >
                  <span>Sedang Dipesan</span>
                </InfoTip>
              </TableHead>
              <TableHead className="sticky top-0 z-10 w-32 border-b bg-muted pr-4 text-right">
                <InfoTip
                  tip="Jumlah rekomendasi beli agar stok aman sampai pengiriman berikutnya tiba."
                  className="cursor-help"
                >
                  <span>Saran Beli</span>
                </InfoTip>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map((group) => {
              const groupKey = group.supplierId ?? "__none__";
              const isCollapsed = collapsed.has(groupKey);
              const groupTotalQty = group.items.reduce((s, i) => s + i.orderQty, 0);
              const groupEstValue = group.items.reduce(
                (s, i) => s + i.orderQty * (hppMap[i.productId] ?? 0),
                0,
              );
              const oosCount = group.items.filter((i) => i.totalStock <= 0).length;
              const groupAllSelected = group.items.every((i) => selected.has(i.productId));

              return (
                <Fragment key={groupKey}>
                  <TableRow
                    className="cursor-pointer border-t border-border bg-secondary/60 hover:bg-secondary/85"
                    onClick={() => toggleCollapse(groupKey)}
                  >
                    <TableCell
                      className="py-2 pl-4"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSelectGroup(group.items);
                      }}
                    >
                      <button
                        type="button"
                        aria-label={`Pilih semua produk dari ${group.supplierName}`}
                        aria-pressed={groupAllSelected}
                        className={`flex h-[17px] w-[17px] items-center justify-center rounded-[5px] border text-[11px] ${
                          groupAllSelected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-card"
                        }`}
                      >
                        {groupAllSelected ? "✓" : ""}
                      </button>
                    </TableCell>
                    <TableCell colSpan={5} className="py-2 pr-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                          {isCollapsed ? (
                            <ChevronRight className="size-4 text-muted-foreground" />
                          ) : (
                            <ChevronDown className="size-4 text-muted-foreground" />
                          )}
                          <span className={group.supplierId ? "text-foreground" : "text-muted-foreground"}>
                            {group.supplierName}
                          </span>
                        </span>
                        {oosCount > 0 && (
                          <Badge variant="destructive" className="h-5 px-2 text-[10.5px]">
                            {oosCount} habis
                          </Badge>
                        )}
                        <div className="ml-auto flex items-center gap-3">
                          <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                            {group.items.length} SKU · {fmt.format(groupTotalQty)} unit
                            {showCost && groupEstValue > 0 ? ` · Est. Rp ${formatRp(groupEstValue)}` : ""}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 rounded-lg bg-card px-2.5 text-[11.5px] font-medium"
                            onClick={(e) => {
                              e.stopPropagation();
                              onBuyGroup(group.items, group.supplierId);
                            }}
                          >
                            <ShoppingBag className="mr-1 size-3" />
                            Buat PO
                          </Button>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>

                  {!isCollapsed &&
                    group.items.map((item) => {
                      const isSelected = selected.has(item.productId);
                      const hpp = hppMap[item.productId] ?? 0;
                      const estCost = item.orderQty * hpp;

                      return (
                        <TableRow
                          key={item.productId}
                          className={`cursor-pointer border-t border-border/40 ${
                            isSelected ? "bg-accent/70 hover:bg-accent" : "hover:bg-muted/40"
                          }`}
                          onClick={() => onToggleSelect(item.productId)}
                        >
                          <TableCell className="pl-4">
                            <span
                              className={`flex h-[17px] w-[17px] items-center justify-center rounded-[5px] border text-[11px] ${
                                isSelected
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-card"
                              }`}
                            >
                              {isSelected ? "✓" : ""}
                            </span>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-foreground">{item.name}</span>
                              {item.totalStock <= 0 && (
                                <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                                  Habis
                                </Badge>
                              )}
                              {item.stage === "IKLAN_MATI" ? (
                                <Badge variant="warning" className="h-4 px-1.5 text-[10px]">
                                  Iklan Mati · Tutup antre
                                </Badge>
                              ) : (item.pendingOnly || item.reorderEnabled === false) ? (
                                <Badge variant="warning" className="h-4 px-1.5 text-[10px]">
                                  Tutup antre
                                </Badge>
                              ) : null}
                            </div>
                            <div className="font-mono text-[10.5px] text-[var(--bos-accent)]">
                              {item.sku}
                            </div>
                          </TableCell>
                          <TableCell
                            className={`text-right font-mono tabular-nums ${
                              item.totalStock <= 0
                                ? "font-bold text-danger"
                                : "font-semibold text-foreground"
                            }`}
                          >
                            <div>{fmt.format(item.totalStock)}</div>
                            {(item.pendingOrderQty ?? 0) > 0 && (
                              <div className="text-[10px] font-normal text-warning">
                                -{fmt.format(item.pendingOrderQty ?? 0)} antre
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono text-muted-foreground tabular-nums">
                            {item.smartAvg > 0 ? item.smartAvg.toFixed(1) : "–"}
                          </TableCell>
                          <TableCell className="text-right">
                            {item.poActiveQty > 0 || item.poPendingQty > 0 ? (
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                {item.poActiveQty > 0 && (
                                  <Badge variant="info" className="font-mono text-[10.5px]">
                                    Dipesan {fmt.format(item.poActiveQty)}
                                  </Badge>
                                )}
                                {item.poPendingQty > 0 && (
                                  <Badge variant="violet" className="font-mono text-[10.5px]">
                                    Persetujuan {fmt.format(item.poPendingQty)}
                                  </Badge>
                                )}
                              </div>
                            ) : (
                              <span className="text-muted-foreground">–</span>
                            )}
                          </TableCell>
                          <TableCell className="pr-4 text-right">
                            <div className="font-mono font-bold text-danger tabular-nums">
                              {fmt.format(item.orderQty)}
                            </div>
                            {showCost && hpp > 0 && (
                              <div className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                Est. Rp {formatRp(estCost)}
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
