"use client";

import React from "react";
import { ChevronRight, ImageIcon, MoreHorizontal, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { formatDate, formatRp } from "@/lib/format";
import {
  PurchaseOrder,
  poStatusBadge,
  poTotalBuy,
  poTotalQty,
  sourceBadge,
} from "./types";

interface PORowProps {
  po: PurchaseOrder;
  showActions: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
  isOwner: boolean;
  isFinance: boolean;
  actionMenuOpen: boolean;
  onToggleActionMenu: () => void;
  onCloseActionMenu: () => void;
  onOpenAttachment: (poId: string, kind: "invoice" | "proof", title: string) => void;
  onOpenOrderDialog: (po: PurchaseOrder) => void;
  onOpenPayDialog: (po: PurchaseOrder) => void;
  onOpenReceiveDialog: (po: PurchaseOrder) => void;
  onOpenResiDialog: (po: PurchaseOrder) => void;
  onOpenCancelDialog: (po: PurchaseOrder) => void;
}

export function PORow({
  po,
  showActions,
  isExpanded,
  onToggleExpand,
  isOwner,
  isFinance,
  actionMenuOpen,
  onToggleActionMenu,
  onCloseActionMenu,
  onOpenAttachment,
  onOpenOrderDialog,
  onOpenPayDialog,
  onOpenReceiveDialog,
  onOpenResiDialog,
  onOpenCancelDialog,
}: PORowProps) {
  const totalBuy = poTotalBuy(po);
  const selisih = po.totalInvoice != null ? po.totalInvoice - totalBuy : null;
  const stBadge = poStatusBadge[po.status] ?? { label: po.status, className: "bg-muted text-foreground border-border" };
  const srcBadge = sourceBadge[po.source];

  return (
    <>
      <TableRow
        className="hover:bg-muted/30 cursor-pointer border-border/40"
        onClick={onToggleExpand}
      >
        <TableCell className="w-8 text-center">
          <ChevronRight className={`h-4 w-4 text-muted-foreground transition-transform ${isExpanded ? "rotate-90" : ""}`} />
        </TableCell>
        <TableCell className="font-mono text-[11.5px] text-primary font-semibold">{po.poNumber}</TableCell>
        <TableCell>
          <Badge className={stBadge.className}>{stBadge.label}</Badge>
        </TableCell>
        <TableCell>
          <div className="font-semibold text-foreground">{po.supplier?.name ?? "—"}</div>
          {srcBadge && (
            <div className="text-[10.5px] text-muted-foreground">
              {srcBadge.label}{po.trackingNo ? ` · Resi ${po.trackingNo}` : ""}
            </div>
          )}
        </TableCell>
        <TableCell>{po.warehouse?.name ?? "-"}</TableCell>
        <TableCell className="text-right font-mono">{poTotalQty(po).toLocaleString()}</TableCell>
        <TableCell className="text-right font-mono font-semibold text-foreground">
          Rp {formatRp(po.totalInvoice ?? totalBuy)}
        </TableCell>
        <TableCell className="font-mono text-[11.5px] text-muted-foreground">
          {po.status === "RECEIVED" ? formatDate(po.receivedDate) : formatDate(po.orderDate)}
        </TableCell>
        {showActions && (
          <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
            <div className="flex gap-1 justify-end items-center pr-1">
              {po.invoiceImageUrl && (
                <button
                  type="button"
                  onClick={() => onOpenAttachment(po.id, "invoice", `Invoice ${po.poNumber}`)}
                  className="text-muted-foreground hover:text-primary p-1"
                  title="Lihat foto invoice"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                </button>
              )}
              {po.paymentProofUrl && (
                <button
                  type="button"
                  onClick={() => onOpenAttachment(po.id, "proof", `Bukti Bayar ${po.poNumber}`)}
                  className="text-success hover:text-success p-1"
                  title="Lihat bukti bayar"
                >
                  <Wallet className="h-3.5 w-3.5" />
                </button>
              )}
              {po.status === "APPROVED" && isOwner && (
                <Button size="sm" className="font-semibold" onClick={() => onOpenOrderDialog(po)} title="Isi detail order (No.Shopee, harga, total invoice)">
                  Isi Detail Order
                </Button>
              )}
              {po.status === "ORDERED" && (isOwner || isFinance) && (
                <Button size="sm" className="font-semibold" onClick={() => onOpenPayDialog(po)} title="Bayar pesanan">
                  Bayar
                </Button>
              )}
              {po.status === "PAID" && isOwner && (
                <Button size="sm" className="font-semibold" onClick={() => onOpenReceiveDialog(po)} title="Terima barang">
                  Terima
                </Button>
              )}
              {isOwner && (po.status === "ORDERED" || po.status === "PAID") && (
                <span className="relative">
                  <Button size="sm" variant="outline" className="h-8 w-8 p-0" title="Aksi lain" onClick={onToggleActionMenu}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                  {actionMenuOpen && (
                    <span className="absolute right-0 top-9 z-20 w-40 rounded-lg border border-border bg-card p-1 text-left shadow-xs">
                      {po.status === "PAID" && po.source === "wa" && (
                        <button
                          type="button"
                          className="block w-full rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-muted"
                          onClick={() => { onOpenResiDialog(po); onCloseActionMenu(); }}
                        >
                          Tambahkan resi
                        </button>
                      )}
                      <button
                        type="button"
                        className="block w-full rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-muted"
                        onClick={() => { onOpenCancelDialog(po); onCloseActionMenu(); }}
                      >
                        Batalkan
                      </button>
                    </span>
                  )}
                </span>
              )}
              {isOwner && po.status !== "RECEIVED" && po.status !== "CANCELLED" && po.status !== "ORDERED" && po.status !== "PAID" && (
                <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => onOpenCancelDialog(po)} title="Batalkan">
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </TableCell>
        )}
      </TableRow>
      {isExpanded && (
        <TableRow className="bg-muted/50 hover:bg-muted/50">
          <TableCell colSpan={showActions ? 9 : 8} className="p-0">
            <div className="px-8 py-3">
              <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
                <span>Tgl order: <b className="font-mono font-semibold text-foreground">{formatDate(po.orderDate)}</b></span>
                {po.shopeeOrderNo && (
                  <span className="inline-flex items-center gap-1">
                    No. Pesanan Shopee: <span className="font-mono text-foreground">{po.shopeeOrderNo}</span>
                    <button
                      onClick={() => { navigator.clipboard.writeText(po.shopeeOrderNo!); toast.success("Disalin"); }}
                      className="text-muted-foreground hover:text-primary inline-flex"
                      title="Copy"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                    </button>
                  </span>
                )}
                {po.invoiceImageUrl && <span className="text-info">📎 Invoice terlampir</span>}
                {po.paymentProofUrl && <span className="text-success">✓ Bukti bayar terlampir</span>}
                {po.note && <span>Catatan: {po.note}</span>}
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/40 text-xs text-muted-foreground">
                    <th className="text-left py-1.5 font-medium">SKU</th>
                    <th className="text-left py-1.5 font-medium">Nama</th>
                    <th className="text-right py-1.5 font-medium">Qty</th>
                    <th className="text-right py-1.5 font-medium">Harga Beli</th>
                    <th className="text-right py-1.5 font-medium">Subtotal</th>
                    {selisih != null && <th className="text-right py-1.5 font-medium">Harga Adjusted</th>}
                  </tr>
                </thead>
                <tbody>
                  {po.items.map((item) => {
                    const subtotal = item.buyPrice * item.quantity;
                    const adjustedPrice = selisih != null && totalBuy > 0
                      ? item.buyPrice + (selisih * (subtotal / totalBuy)) / item.quantity
                      : null;
                    return (
                      <tr key={item.id} className="border-b border-border/20">
                        <td className="py-1.5 font-mono text-xs text-primary">{item.product.sku}</td>
                        <td className="py-1.5">{item.product.name}</td>
                        <td className="py-1.5 text-right">{item.quantity}</td>
                        <td className="py-1.5 text-right">Rp {formatRp(item.buyPrice)}</td>
                        <td className="py-1.5 text-right">Rp {formatRp(subtotal)}</td>
                        {adjustedPrice != null && (
                          <td className="py-1.5 text-right font-semibold">Rp {formatRp(adjustedPrice)}</td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="text-xs font-semibold">
                    <td colSpan={4} className="py-1.5 text-right">Total Harga Beli:</td>
                    <td className="py-1.5 text-right">Rp {formatRp(totalBuy)}</td>
                    {selisih != null && <td></td>}
                  </tr>
                  {po.totalInvoice != null && (
                    <>
                      <tr className="text-xs font-semibold">
                        <td colSpan={4} className="py-1.5 text-right">Total Invoice:</td>
                        <td className="py-1.5 text-right">Rp {formatRp(po.totalInvoice)}</td>
                        {selisih != null && <td></td>}
                      </tr>
                      <tr className="text-xs font-semibold">
                        <td colSpan={4} className="py-1.5 text-right">Selisih:</td>
                        <td className={`py-1.5 text-right ${selisih! > 0 ? "text-danger" : selisih! < 0 ? "text-success" : ""}`}>
                          {selisih! > 0 ? "+" : ""}Rp {formatRp(selisih!)}
                        </td>
                        {selisih != null && <td></td>}
                      </tr>
                    </>
                  )}
                </tfoot>
              </table>
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
