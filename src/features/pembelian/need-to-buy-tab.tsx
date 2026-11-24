"use client";

import React from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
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
  onToggleSelect: (productId: string) => void;
  onToggleSelectGroup: (items: RopItem[]) => void;
}

export function NeedToBuyTab({
  hasItems,
  groups,
  selected,
  onToggleSelect,
  onToggleSelectGroup,
}: NeedToBuyTabProps) {
  return (
    <div className="flex flex-col gap-3 pb-1">
      {!hasItems ? (
        <Card className="shrink-0">
          <CardContent className="py-12 text-center text-[13px] text-muted-foreground">
            Semua stok tercukupi
          </CardContent>
        </Card>
      ) : (
        groups.map((group) => {
          const groupKey = group.supplierId ?? "__none__";
          const groupTotalQty = group.items.reduce((s, i) => s + i.orderQty, 0);
          const groupAllSelected = group.items.every((i) => selected.has(i.productId));
          return (
            <div key={groupKey} className="shrink-0 overflow-hidden rounded-xl bg-card ring-1 ring-border shadow-xs">
              <div
                className="flex cursor-pointer items-center gap-2.5 border-b border-border/60 bg-muted px-4 py-2.5"
                onClick={() => onToggleSelectGroup(group.items)}
              >
                <span
                  className={`flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border text-[11px] ${
                    groupAllSelected ? "border-primary bg-primary text-white" : "border-border bg-card"
                  }`}
                >
                  {groupAllSelected ? "✓" : ""}
                </span>
                <span className={`whitespace-nowrap text-[13px] font-bold ${group.supplierId ? "text-foreground" : "italic text-muted-foreground"}`}>
                  {group.supplierName}
                </span>
                <span className="ml-auto whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                  {group.items.length} SKU · {groupTotalQty.toLocaleString()} unit
                </span>
              </div>
              <Table className="table-fixed [&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2.5">
                <TableHeader>
                  <TableRow className="hover:bg-transparent border-0">
                    <TableHead className="w-10"></TableHead>
                    <TableHead>Produk</TableHead>
                    <TableHead className="w-20 text-right">Stok</TableHead>
                    <TableHead className="w-20 text-right">WMA</TableHead>
                    <TableHead className="w-36 text-right">PO Aktif</TableHead>
                    <TableHead className="w-24 text-right">Order Qty</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {group.items.map((item) => {
                    const isSelected = selected.has(item.productId);
                    return (
                      <TableRow
                        key={item.productId}
                        className={`cursor-pointer border-t border-border/40 ${isSelected ? "bg-accent hover:bg-accent" : "hover:bg-muted/40"}`}
                        onClick={() => onToggleSelect(item.productId)}
                      >
                        <TableCell className="pl-4">
                          <span
                            className={`flex h-[17px] w-[17px] items-center justify-center rounded-[5px] border text-[11px] ${
                              isSelected ? "border-primary bg-primary text-white" : "border-border bg-card"
                            }`}
                          >
                            {isSelected ? "✓" : ""}
                          </span>
                        </TableCell>
                        <TableCell>
                          <div className="font-semibold text-foreground">{item.name}</div>
                          <div className="font-mono text-[10px] text-primary">{item.sku}</div>
                        </TableCell>
                        <TableCell className={`text-right font-mono ${item.totalStock === 0 ? "font-bold text-danger" : "font-semibold text-foreground"}`}>
                          {item.totalStock.toLocaleString()}
                        </TableCell>
                        <TableCell className="text-right font-mono text-muted-foreground">
                          {item.smartAvg.toFixed(1)}
                        </TableCell>
                        <TableCell className="text-right">
                          {item.poActiveQty > 0 || item.poPendingQty > 0 ? (
                            <div className="flex items-center justify-end gap-1 flex-wrap">
                              {item.poActiveQty > 0 && (
                                <Badge className="bg-warning-muted text-warning hover:bg-warning-muted border-warning-border font-mono text-[10.5px]">
                                  {item.poActiveQty}
                                </Badge>
                              )}
                              {item.poPendingQty > 0 && (
                                <Badge
                                  className="bg-info-muted text-info hover:bg-info-muted border-info-border font-mono text-[10.5px]"
                                  title="Sudah diajukan, menunggu approval"
                                >
                                  Diajukan {item.poPendingQty}
                                </Badge>
                              )}
                            </div>
                          ) : <span className="text-muted-foreground">–</span>}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-danger">
                          {item.orderQty.toLocaleString()}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          );
        })
      )}
    </div>
  );
}
