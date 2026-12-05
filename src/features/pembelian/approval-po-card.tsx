"use client";

import { AlertTriangle, Check, Copy, X } from "lucide-react";
import { toast } from "sonner";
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
import { parseOverrideNote } from "@/domains/rop/po-override";
import { formatDate, formatRp } from "@/lib/format";
import {
  computePoApprovalSummary,
  type ApprovalDecisionMap,
  type ApprovalMode,
  type ApprovalPO,
} from "./approval-helpers";

interface ApprovalPoCardProps {
  po: ApprovalPO;
  decisions: ApprovalDecisionMap;
  canApprove: boolean;
  showCost: boolean;
  submitting: boolean;
  onSetItemDecision: (itemId: string, mode: ApprovalMode) => void;
  onSetAllDecisions: (po: ApprovalPO, mode: ApprovalMode) => void;
  onSubmit: (po: ApprovalPO) => void;
  onRequestCancelPo: (po: ApprovalPO) => void;
}

const fmt = new Intl.NumberFormat("id-ID");

export function ApprovalPoCard({
  po,
  decisions,
  canApprove,
  showCost,
  submitting,
  onSetItemDecision,
  onSetAllDecisions,
  onSubmit,
  onRequestCancelPo,
}: ApprovalPoCardProps) {
  const summary = computePoApprovalSummary(po, decisions);
  const overrideInfo = parseOverrideNote(po.note);
  const displayNote = overrideInfo ? overrideInfo.cleanNote : po.note;
  const allApproved = summary.approvedCount === po.items.length;
  const allRejected = summary.approvedCount === 0;
  const showInvoiceDiff =
    allApproved &&
    summary.invoiceDiff != null &&
    Math.abs(summary.invoiceDiff) >= 1;

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex flex-col gap-3 border-b border-border bg-secondary/45 px-5 py-3.5 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[13.5px] font-semibold text-foreground">
              {po.poNumber}
            </span>
            <Badge variant="violet">Menunggu Persetujuan</Badge>
            <Badge variant="neutral">
              {po.source === "shopee" ? "Shopee" : "WA Langganan"}
            </Badge>
            {overrideInfo && (
              <Badge variant="danger">PO Override</Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground">
            <span className="font-medium text-foreground">
              {po.supplier?.name ?? "Tanpa supplier"}
            </span>
            <span aria-hidden="true">·</span>
            <span>{po.warehouse?.name ?? "—"}</span>
            {po.orderDate && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatDate(po.orderDate)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {po.items.length} SKU
            </span>
            {po.shopeeOrderNo && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  No. Pesanan{" "}
                  <span className="font-mono text-foreground">
                    {po.shopeeOrderNo}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(po.shopeeOrderNo!)
                        .then(() => toast.success("No. pesanan disalin"))
                        .catch(() => toast.error("Gagal menyalin no. pesanan"));
                    }}
                    className="inline-flex items-center rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    title="Salin no. pesanan"
                    aria-label={`Salin no. pesanan ${po.shopeeOrderNo}`}
                  >
                    <Copy className="size-3" />
                  </button>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 md:flex-col md:items-end md:gap-2">
          {showCost && (
            <div className="md:text-right">
              <div className="text-[11px] font-medium text-muted-foreground">
                Estimasi Disetujui
              </div>
              <div className="font-mono text-[15px] font-semibold text-foreground tabular-nums">
                Rp {formatRp(summary.estApprovedTotal)}
              </div>
              {showInvoiceDiff && (
                <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  Termasuk ongkir/diskon {summary.invoiceDiff! > 0 ? "+" : ""}
                  Rp {formatRp(summary.invoiceDiff!)}
                </div>
              )}
            </div>
          )}

          {canApprove && po.items.length > 1 && (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={allApproved || submitting}
                onClick={() => onSetAllDecisions(po, "approve")}
              >
                Setujui Semua
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={allRejected || submitting}
                onClick={() => onSetAllDecisions(po, "reject")}
              >
                Tolak Semua
              </Button>
            </div>
          )}
        </div>
      </div>

      <CardContent className="p-0">
        <Table className="min-w-[640px] [&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2.5">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="min-w-[240px] pl-5">Produk</TableHead>
              <TableHead className="w-28 text-right">Stok Gudang</TableHead>
              <TableHead className="w-24 text-right">Diminta</TableHead>
              {showCost && (
                <TableHead className="w-32 text-right">Harga Beli</TableHead>
              )}
              {showCost && (
                <TableHead className="w-36 text-right">Subtotal</TableHead>
              )}
              <TableHead className="w-[184px] pr-5 text-right">
                Keputusan
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {po.items.map((it) => {
              const isApprove = (decisions[it.id] ?? "approve") === "approve";
              const subtotal = it.buyPrice * it.quantity;
              return (
                <TableRow
                  key={it.id}
                  className={
                    isApprove
                      ? "hover:bg-muted/30"
                      : "bg-danger-muted/35 hover:bg-danger-muted/45"
                  }
                >
                  <TableCell className="pl-5 whitespace-normal">
                    <div
                      className={`font-medium leading-snug ${
                        isApprove
                          ? "text-foreground"
                          : "text-muted-foreground line-through"
                      }`}
                    >
                      {it.product.name}
                    </div>
                    <div className="font-mono text-[11px] text-[var(--bos-accent)]">
                      {it.product.sku}
                    </div>
                  </TableCell>
                  <TableCell
                    className={`text-right font-mono tabular-nums ${
                      it.warehouseStock !== null && it.warehouseStock <= 0
                        ? "font-semibold text-danger"
                        : "text-muted-foreground"
                    }`}
                  >
                    {it.warehouseStock === null
                      ? "—"
                      : fmt.format(it.warehouseStock)}
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold text-foreground tabular-nums">
                    {fmt.format(it.quantity)}
                  </TableCell>
                  {showCost && (
                    <TableCell className="text-right font-mono text-muted-foreground tabular-nums">
                      Rp {formatRp(it.buyPrice)}
                    </TableCell>
                  )}
                  {showCost && (
                    <TableCell
                      className={`text-right font-mono font-medium tabular-nums ${
                        isApprove
                          ? "text-foreground"
                          : "text-muted-foreground line-through"
                      }`}
                    >
                      Rp {formatRp(subtotal)}
                    </TableCell>
                  )}
                  <TableCell className="pr-5 text-right">
                    <div
                      role="group"
                      aria-label={`Keputusan ${it.product.sku}`}
                      className="inline-flex rounded-[9px] border border-border bg-secondary/70 p-0.5"
                    >
                      <button
                        type="button"
                        disabled={!canApprove || submitting}
                        aria-pressed={isApprove}
                        onClick={() => onSetItemDecision(it.id, "approve")}
                        className={`inline-flex h-7 items-center gap-1 rounded-[7px] border px-2.5 text-[12px] transition-colors disabled:pointer-events-none disabled:opacity-50 ${
                          isApprove
                            ? "border-success-border bg-success-muted font-semibold text-success shadow-xs"
                            : "border-transparent text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Check className="size-3.5" />
                        Setuju
                      </button>
                      <button
                        type="button"
                        disabled={!canApprove || submitting}
                        aria-pressed={!isApprove}
                        onClick={() => onSetItemDecision(it.id, "reject")}
                        className={`inline-flex h-7 items-center gap-1 rounded-[7px] border px-2.5 text-[12px] transition-colors disabled:pointer-events-none disabled:opacity-50 ${
                          !isApprove
                            ? "border-danger-border bg-danger-muted font-semibold text-danger shadow-xs"
                            : "border-transparent text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <X className="size-3.5" />
                        Tolak
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>

        {overrideInfo && (
          <div className="border-t border-danger-border bg-danger-muted/65 px-5 py-2.5 text-[12px] text-danger">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1 font-semibold">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                PO Override ({overrideInfo.overrideSkuCount ?? po.items.length} SKU melebihi saran ROP)
              </span>
              <span className="text-foreground">
                Peminta: <b>{overrideInfo.requester}</b>
              </span>
              <span className="text-foreground">
                Alasan: <b>{overrideInfo.reason}</b>
              </span>
              {overrideInfo.requestedQty !== null && overrideInfo.suggestedQty !== null && (
                <span className="font-mono text-[11px] tabular-nums text-danger">
                  Diminta {fmt.format(overrideInfo.requestedQty)} vs Saran {fmt.format(overrideInfo.suggestedQty)} pcs
                </span>
              )}
            </div>
          </div>
        )}

        {displayNote && (
          <div className="border-t border-border bg-card px-5 py-2.5 text-[12px] text-muted-foreground">
            <span className="font-medium text-foreground">Catatan:</span>{" "}
            {displayNote}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-secondary/35 px-5 py-3">
          <div className="text-[12px] text-muted-foreground">
            {allApproved ? (
              <span>
                Semua <b className="text-foreground">{summary.approvedCount}</b>{" "}
                SKU disetujui · langsung masuk{" "}
                <b className="text-foreground">Belum Bayar</b>
              </span>
            ) : allRejected ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-danger">
                <AlertTriangle className="size-3.5 shrink-0" />
                Semua SKU ditolak — PO ini akan dibatalkan
              </span>
            ) : (
              <span>
                <b className="text-foreground">{summary.approvedCount}</b> SKU
                disetujui,{" "}
                <b className="text-danger">{summary.rejectedCount}</b> SKU
                ditolak (dibuang dari PO)
              </span>
            )}
          </div>

          {allRejected ? (
            <Button
              type="button"
              variant="destructive"
              disabled={!canApprove || submitting}
              onClick={() => onRequestCancelPo(po)}
              className="h-9 px-4 text-[13px] font-semibold"
            >
              {submitting ? "Memproses..." : "Batalkan PO"}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!canApprove || submitting}
              onClick={() => onSubmit(po)}
              className="h-9 px-4 text-[13px] font-semibold"
            >
              {submitting ? "Memproses..." : "Selesaikan Persetujuan"}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
