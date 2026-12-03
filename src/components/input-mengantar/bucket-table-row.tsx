"use client";

import Link from "next/link";
import { AlertTriangle, Trash2, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { KodeposAutocomplete, PaymentBadge, ReceiverScoreCell, StockIssueCell } from "./bucket-cells";
import { fmtDateOnly, isRiskyReceiver, shortWarehouseName, type Bucket, type Row } from "./types";

export type ConfirmDialogState =
  | { kind: "exclude"; scalevOrderId: string; orderId: string }
  | { kind: "fix_gudang"; scalevOrderId: string; orderId: string; warehouseName: string }
  | { kind: "reconcile_sent"; scalevOrderId: string; orderId: string }
  | { kind: "reconcile_failed"; scalevOrderId: string; orderId: string }
  | null;

export function BucketTableHeaderRow({
  bucket,
  selectable,
  allVisibleSelected,
  onToggleAll,
}: {
  bucket: Bucket;
  selectable: boolean;
  allVisibleSelected: boolean;
  onToggleAll: () => void;
}) {
  const showExclude = bucket === "ready" || bucket === "needs_review" || bucket === "stok_kurang";
  const isUncertain = bucket === "send_uncertain";
  return (
    <TableRow className="bg-muted hover:bg-muted">
      {selectable && (
        <TableHead className="w-10">
          <input
            type="checkbox"
            checked={allVisibleSelected}
            onChange={onToggleAll}
            aria-label="Pilih semua order yang tampil"
            className="h-4 w-4 rounded border-border accent-primary"
          />
        </TableHead>
      )}
      <TableHead>{bucket === "ready" ? "Order" : "Order ID"}</TableHead>
      <TableHead>Penerima</TableHead>
      <TableHead>Tujuan</TableHead>
      {bucket !== "stok_kurang" && bucket !== "ready" && bucket !== "sent" && !isUncertain && <TableHead>Kodepos</TableHead>}
      {bucket === "bad_kodepos" && <TableHead>Perbaiki Kodepos</TableHead>}
      {bucket === "stok_kurang" && <TableHead>Masalah / Tindakan</TableHead>}
      {bucket === "needs_review" && <TableHead>Notes / Masalah CS</TableHead>}
      {bucket === "ready" && <TableHead>Bayar</TableHead>}
      {(bucket === "ready" || bucket === "sent") && <TableHead>Kurir</TableHead>}
      {(bucket === "ready" || bucket === "sent") && <TableHead>CS</TableHead>}
      {bucket === "ready" && <TableHead>Skor</TableHead>}
      {(bucket === "sent" || isUncertain) && <TableHead>Resi</TableHead>}
      {isUncertain && <TableHead>Status / Catatan</TableHead>}
      {bucket === "failed" && <TableHead>Error</TableHead>}
      {bucket !== "stok_kurang" && <TableHead className="text-right">Qty</TableHead>}
      {(showExclude || bucket === "excluded" || isUncertain) && (
        <TableHead className={isUncertain ? "text-right" : "w-[46px] text-right"}>Aksi</TableHead>
      )}
    </TableRow>
  );
}

export function BucketOrderRow({
  bucket,
  row: r,
  groupSku,
  selectable,
  selected,
  fixingId,
  kodeposEdit,
  onToggleSelect,
  onKodeposChange,
  onConfirm,
  onRestore,
}: {
  bucket: Bucket;
  row: Row;
  groupSku?: string;
  selectable: boolean;
  selected: boolean;
  fixingId: string | null;
  kodeposEdit?: string;
  onToggleSelect: (scalevOrderId: string) => void;
  onKodeposChange: (scalevOrderId: string, val: string) => void;
  onConfirm: (state: ConfirmDialogState) => void;
  onRestore: (scalevOrderId: string, orderId: string) => void;
}) {
  const risky = bucket === "ready" && isRiskyReceiver(r);
  const rowSelectable =
    bucket === "bad_kodepos" ||
    (bucket === "needs_review" && r.needsReviewReason !== "assignee_unmapped" && Boolean(r.notes?.trim()));
  const showExclude = bucket === "ready" || bucket === "needs_review" || bucket === "stok_kurang";
  const isChildStockRow = bucket === "stok_kurang";
  const isUncertain = bucket === "send_uncertain";

  return (
    <TableRow className={risky ? "bg-danger-muted/50 hover:bg-danger-muted/80" : undefined}>
      {selectable && (
        <TableCell className="w-10">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect(r.scalevOrderId)}
            disabled={!rowSelectable}
            aria-label={`Pilih order ${r.orderId}`}
            className="h-4 w-4 rounded border-border accent-primary disabled:opacity-40"
          />
        </TableCell>
      )}
      <TableCell
        className={
          isChildStockRow
            ? "border-l-2 border-l-[var(--bos-accent)]/25 !pl-8"
            : undefined
        }
      >
        <div className="flex flex-col gap-0.5">
          <span className="font-mono text-[12px] font-medium text-foreground">{r.orderId}</span>
          {bucket === "ready" && (
            <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
              {fmtDateOnly(r.confirmedAt)}
            </span>
          )}
        </div>
      </TableCell>
      <TableCell className="max-w-[165px]">
        <div className="flex flex-col gap-0.5">
          <span className="inline-flex items-center gap-1 truncate text-[12.5px] font-medium text-foreground">
            {risky && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="inline-flex shrink-0 cursor-help text-danger" aria-label="Penerima berisiko tinggi luar Jawa-Bali">
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  }
                />
                <TooltipContent>Skor COD rendah di luar Jawa-Bali — pastikan cek sebelum kirim</TooltipContent>
              </Tooltip>
            )}
            <span className="truncate">{r.receiverName ?? "-"}</span>
          </span>
          {r.receiverPhone ? (
            <span className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">{r.receiverPhone}</span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="max-w-[160px] text-[12px]">
        <div className="flex flex-col">
          <span className="truncate text-foreground">{r.kecamatan ?? "-"}</span>
          <span className="truncate text-[11px] text-muted-foreground">{r.city ?? "-"}</span>
        </div>
      </TableCell>
      {bucket !== "stok_kurang" && bucket !== "ready" && bucket !== "sent" && !isUncertain && (
        <TableCell className="font-mono text-[12px]">
          {bucket === "bad_kodepos" ? (
            r.postalCode ? <span className="text-danger">{r.postalCode}</span> : <Badge variant="danger">Kosong</Badge>
          ) : (
            r.postalCode ?? "-"
          )}
        </TableCell>
      )}
      {bucket === "bad_kodepos" && (
        <TableCell className="min-w-[210px] whitespace-normal">
          <div className="flex flex-col gap-1">
            <KodeposAutocomplete
              value={kodeposEdit ?? r.suggestedKodepos ?? r.kodeposCandidates[0]?.kodepos ?? ""}
              candidates={r.kodeposCandidates}
              onChange={(v) => onKodeposChange(r.scalevOrderId, v)}
              ariaLabel={`Kodepos pengganti untuk order ${r.orderId}`}
            />
            <span className="text-[11px] leading-snug text-muted-foreground">
              {r.suggestedKodepos ? `Saran sistem: ${r.suggestedKodepos}` : (r.validationNote ?? "Periksa kodepos secara manual")}
            </span>
          </div>
        </TableCell>
      )}
      {bucket === "stok_kurang" && (
        <TableCell className="min-w-[260px] max-w-[400px] whitespace-normal">
          <StockIssueCell
            row={r}
            groupSku={groupSku}
            fixingId={fixingId}
            onRequestFixGudang={(targetRow, warehouseName) =>
              onConfirm({ kind: "fix_gudang", scalevOrderId: targetRow.scalevOrderId, orderId: targetRow.orderId, warehouseName })
            }
          />
        </TableCell>
      )}
      {bucket === "needs_review" && (
        <TableCell className="min-w-[240px] max-w-[360px] whitespace-normal">
          {r.needsReviewReason === "assignee_unmapped" ? (
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Badge variant="danger" className="w-fit text-[11px]">CS belum dipetakan</Badge>
                <span className="text-[11.5px] leading-snug text-muted-foreground">
                  Handler: {r.scalevHandlerName ?? "-"}{r.scalevHandlerEmail ? ` · ${r.scalevHandlerEmail}` : ""}
                </span>
              </div>
              <Link href="/input-mengantar/handler-mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "h-7 shrink-0 px-2.5 text-[11.5px]" })}>
                Mapping
              </Link>
            </div>
          ) : (
            <span className="block text-[12px] leading-snug text-warning">{r.notes}</span>
          )}
        </TableCell>
      )}
      {bucket === "ready" && (
        <TableCell><PaymentBadge paymentMethod={r.paymentMethod} codAmount={r.codAmount} /></TableCell>
      )}
      {(bucket === "ready" || bucket === "sent") && (
        <TableCell className="text-[12px]">
          <div className="flex flex-col gap-0.5">
            <span>
              <span className="font-medium text-foreground">{r.courier ?? "-"}</span>
              {r.courierService ? <span className="text-muted-foreground"> {r.courierService}</span> : null}
            </span>
            <span className="text-[11px] text-muted-foreground">Gudang {shortWarehouseName(r.origin)}</span>
          </div>
        </TableCell>
      )}
      {(bucket === "ready" || bucket === "sent") && (
        <TableCell className="max-w-[115px] text-[12px]">
          <span className="block truncate text-foreground">
            {r.scalevHandlerName ?? r.scalevHandlerEmail ?? "-"}
          </span>
        </TableCell>
      )}
      {bucket === "ready" && <TableCell><ReceiverScoreCell r={r} /></TableCell>}
      {(bucket === "sent" || isUncertain) && (
        <TableCell className="font-mono text-[12px] text-foreground">
          {r.resi ? r.resi : isUncertain ? <Badge variant="warning">Belum ada resi</Badge> : "-"}
        </TableCell>
      )}
      {isUncertain && (
        <TableCell className="min-w-[260px] max-w-[400px] whitespace-normal">
          <div className="flex flex-col items-start gap-1">
            <Badge variant="danger" className="text-[11px]">
              {r.bucket === "sending" ? "Sedang dikirim" : "Perlu rekonsiliasi"}
            </Badge>
            <span className="text-[11.5px] leading-snug text-muted-foreground">
              {r.sendError ?? "Status pengiriman perlu dicek di dashboard Mengantar dan Scalev."}
            </span>
          </div>
        </TableCell>
      )}
      {bucket === "failed" && (
        <TableCell className="min-w-[240px] max-w-[360px] whitespace-normal">
          <span className="block text-[12px] leading-snug text-danger">{r.sendError ?? "-"}</span>
        </TableCell>
      )}
      {bucket !== "stok_kurang" && (
        <TableCell className="text-right font-mono text-[12px] font-medium tabular-nums">{r.quantity ?? "-"}</TableCell>
      )}
      {showExclude && (
        <TableCell className="text-right">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="text-muted-foreground hover:bg-danger-muted hover:text-danger"
                  aria-label={`Keluarkan order ${r.orderId} dari siklus`}
                  disabled={fixingId !== null}
                  onClick={() => onConfirm({ kind: "exclude", scalevOrderId: r.scalevOrderId, orderId: r.orderId })}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              }
            />
            <TooltipContent>Keluarkan dari siklus</TooltipContent>
          </Tooltip>
        </TableCell>
      )}
      {bucket === "excluded" && (
        <TableCell className="text-right">
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-[11.5px]"
            disabled={fixingId === r.scalevOrderId}
            onClick={() => onRestore(r.scalevOrderId, r.orderId)}
          >
            <Undo2 className="h-3.5 w-3.5" />
            {fixingId === r.scalevOrderId ? "..." : "Kembalikan"}
          </Button>
        </TableCell>
      )}
      {isUncertain && (
        <TableCell className="text-right">
          <div className="inline-flex items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-[11.5px]"
              disabled={fixingId !== null}
              onClick={() => onConfirm({ kind: "reconcile_sent", scalevOrderId: r.scalevOrderId, orderId: r.orderId })}
            >
              Terkirim
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-[11.5px] text-danger hover:bg-danger-muted hover:text-danger"
              disabled={fixingId !== null}
              onClick={() => onConfirm({ kind: "reconcile_failed", scalevOrderId: r.scalevOrderId, orderId: r.orderId })}
            >
              Lepas Stok
            </Button>
          </div>
        </TableCell>
      )}
    </TableRow>
  );
}
