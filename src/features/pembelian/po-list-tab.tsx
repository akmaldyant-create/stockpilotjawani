"use client";

import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { PORow } from "./po-row";
import {
  ActiveStatusFilter,
  PoStats,
  PurchaseOrder,
  WarehouseOption,
} from "./types";

interface PoListTabProps {
  mode: "active" | "received";
  orders: PurchaseOrder[];
  ordersLoading: boolean;
  ordersPage: number;
  ordersTotalPages: number;
  onPageChange: (page: number) => void;
  poStatsFiltered?: PoStats;
  activeStatusFilter?: ActiveStatusFilter;
  onStatusFilterChange?: (status: ActiveStatusFilter) => void;
  warehouseFilter?: string;
  onWarehouseFilterChange?: (warehouseId: string) => void;
  warehouses?: WarehouseOption[];
  expandedPO: string | null;
  onToggleExpand: (poId: string) => void;
  actionMenu: string | null;
  onToggleActionMenu: (poId: string) => void;
  onCloseActionMenu: () => void;
  isOwner: boolean;
  isFinance: boolean;
  onOpenAttachment: (poId: string, kind: "invoice" | "proof", title: string) => void;
  onOpenOrderDialog: (po: PurchaseOrder) => void;
  onOpenPayDialog: (po: PurchaseOrder) => void;
  onOpenReceiveDialog: (po: PurchaseOrder) => void;
  onOpenResiDialog: (po: PurchaseOrder) => void;
  onOpenCancelDialog: (po: PurchaseOrder) => void;
}

export function PoListTab({
  mode,
  orders,
  ordersLoading,
  ordersPage,
  ordersTotalPages,
  onPageChange,
  poStatsFiltered,
  activeStatusFilter = "all",
  onStatusFilterChange,
  warehouseFilter = "",
  onWarehouseFilterChange,
  warehouses = [],
  expandedPO,
  onToggleExpand,
  actionMenu,
  onToggleActionMenu,
  onCloseActionMenu,
  isOwner,
  isFinance,
  onOpenAttachment,
  onOpenOrderDialog,
  onOpenPayDialog,
  onOpenReceiveDialog,
  onOpenResiDialog,
  onOpenCancelDialog,
}: PoListTabProps) {
  const isActiveMode = mode === "active";
  const colSpan = isActiveMode ? 9 : 8;

  const statusChips: Array<[ActiveStatusFilter, string, number, string]> = poStatsFiltered
    ? [
        ["all", "Semua", poStatsFiltered.pendingApproval + poStatsFiltered.approved + poStatsFiltered.active, "bg-primary border-primary"],
        ["PENDING_APPROVAL", "Menunggu", poStatsFiltered.pendingApproval, "bg-primary border-primary"],
        ...(poStatsFiltered.approved > 0
          ? [["APPROVED", "Siap Diorder", poStatsFiltered.approved, "bg-primary border-primary"] as [ActiveStatusFilter, string, number, string]]
          : []),
        ["ORDERED", "Belum Bayar", poStatsFiltered.ordered, "bg-primary border-primary"],
        ["PAID", "Sudah Bayar", poStatsFiltered.paid, "bg-primary border-primary"],
      ]
    : [];

  return (
    <Card className="gap-0 rounded-2xl py-0 overflow-hidden">
      {isActiveMode && poStatsFiltered && onStatusFilterChange && onWarehouseFilterChange && (
        <div className="flex items-center gap-2 px-4 py-2.5 border-b flex-wrap">
          <span className="text-[11px] font-semibold text-muted-foreground">Status:</span>
          {statusChips.map(([key, label, count, activeClass]) => {
            const isSelected = activeStatusFilter === key;
            return (
              <button
                key={key}
                onClick={() => onStatusFilterChange(key)}
                className={`h-7 whitespace-nowrap rounded-full border px-3 text-[11px] font-semibold transition-colors ${
                  isSelected ? `${activeClass} text-white` : "border-border bg-card text-card-foreground hover:bg-muted"
                }`}
              >
                {label} ({count.toLocaleString()})
              </button>
            );
          })}
          <Select value={warehouseFilter || "all"} onValueChange={(v) => onWarehouseFilterChange(!v || v === "all" ? "" : v)}>
            <SelectTrigger size="sm" aria-label="Gudang" className="ml-auto w-[150px] text-[12.5px]">
              <SelectValue placeholder="Semua gudang">
                {(v: string | null) => !v || v === "all" ? "Semua gudang" : warehouses.find((wh) => wh.id === v)?.name ?? "Gudang"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua gudang</SelectItem>
              {warehouses.map((wh) => (
                <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {ordersTotalPages > 1 && (
        <div className="flex items-center justify-end gap-1 border-b px-4 py-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            disabled={ordersPage <= 1 || ordersLoading}
            onClick={() => onPageChange(ordersPage - 1)}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="px-2 text-xs text-muted-foreground">{ordersPage} / {ordersTotalPages}</span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            disabled={ordersPage >= ordersTotalPages || ordersLoading}
            onClick={() => onPageChange(ordersPage + 1)}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      <CardContent className="p-0" {...(isActiveMode ? { "data-po-scroll": "" } : {})}>
        <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2.5">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="sticky top-0 z-10 bg-muted border-b w-8"></TableHead>
              <TableHead className="sticky top-0 z-10 bg-muted border-b">No. PO</TableHead>
              <TableHead className="sticky top-0 z-10 bg-muted border-b">Status</TableHead>
              <TableHead className="sticky top-0 z-10 bg-muted border-b">Supplier</TableHead>
              <TableHead className="sticky top-0 z-10 bg-muted border-b">Gudang</TableHead>
              <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Qty</TableHead>
              <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Total</TableHead>
              <TableHead className="sticky top-0 z-10 bg-muted border-b">
                {isActiveMode ? "Tgl Pesan" : "Tgl Diterima"}
              </TableHead>
              {isActiveMode && (
                <TableHead className="sticky top-0 z-10 bg-muted border-b text-right pr-4">Aksi</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {ordersLoading ? (
              <TableRow>
                <TableCell colSpan={colSpan} className="text-center py-12 text-muted-foreground">Memuat...</TableCell>
              </TableRow>
            ) : orders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={colSpan} className="text-center py-12 text-muted-foreground">
                  {isActiveMode ? "Tidak ada PO pada filter ini" : "Belum ada PO diterima"}
                </TableCell>
              </TableRow>
            ) : (
              orders.map((po) => (
                <PORow
                  key={po.id}
                  po={po}
                  showActions={isActiveMode}
                  isExpanded={expandedPO === po.id}
                  onToggleExpand={() => onToggleExpand(po.id)}
                  isOwner={isOwner}
                  isFinance={isFinance}
                  actionMenuOpen={actionMenu === po.id}
                  onToggleActionMenu={() => onToggleActionMenu(po.id)}
                  onCloseActionMenu={onCloseActionMenu}
                  onOpenAttachment={onOpenAttachment}
                  onOpenOrderDialog={onOpenOrderDialog}
                  onOpenPayDialog={onOpenPayDialog}
                  onOpenReceiveDialog={onOpenReceiveDialog}
                  onOpenResiDialog={onOpenResiDialog}
                  onOpenCancelDialog={onOpenCancelDialog}
                />
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
