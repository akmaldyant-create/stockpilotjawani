"use client";

import { formatRp } from "@/lib/format";
import type { GlobalApprovalSummary } from "./approval-helpers";

interface ApprovalSummaryStripProps {
  summary: GlobalApprovalSummary;
  visiblePos: number;
  hasActiveFilter: boolean;
  showCost: boolean;
}

const fmt = new Intl.NumberFormat("id-ID");

export function ApprovalSummaryStrip({
  summary,
  visiblePos,
  hasActiveFilter,
  showCost,
}: ApprovalSummaryStripProps) {
  const cardClass =
    "flex flex-col justify-between rounded-2xl border border-border bg-card p-3.5 text-left shadow-sm";

  return (
    <div
      className={`grid grid-cols-2 gap-3 ${showCost ? "lg:grid-cols-3" : ""}`}
    >
      <div className={cardClass}>
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
          <span className="size-2 shrink-0 rounded-full bg-violet-solid" />
          Menunggu Persetujuan
        </span>
        <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
          {fmt.format(summary.totalPos)}{" "}
          <span className="font-sans text-[12px] font-medium text-muted-foreground">
            PO
          </span>
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {hasActiveFilter
            ? `Menampilkan ${fmt.format(visiblePos)} dari ${fmt.format(summary.totalPos)} PO`
            : `${fmt.format(summary.totalSkus)} SKU di antrean`}
        </p>
      </div>

      <div className={cardClass}>
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
          <span className="size-2 shrink-0 rounded-full bg-success-solid" />
          Keputusan SKU
        </span>
        <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
          {fmt.format(summary.approvedSkus)}/{fmt.format(summary.totalSkus)}{" "}
          <span className="font-sans text-[12px] font-medium text-muted-foreground">
            SKU
          </span>
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {summary.rejectedSkus > 0
            ? `${fmt.format(summary.rejectedSkus)} SKU ditolak`
            : "Semua SKU siap disetujui"}
        </p>
      </div>

      {showCost && (
        <div className={`${cardClass} col-span-2 lg:col-span-1`}>
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            <span className="size-2 shrink-0 rounded-full bg-info-solid" />
            Estimasi Disetujui
          </span>
          <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
            Rp {formatRp(summary.estApprovedTotal)}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
            {fmt.format(summary.approvedUnits)} unit disetujui
          </p>
        </div>
      )}
    </div>
  );
}
