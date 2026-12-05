"use client";

import { RotateCcw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import type {
  AgingBucketKey,
  AgingBucketRow,
  RtsToSlowDeadSummary,
} from "@/domains/inventory-health/types";
import { formatRpCompact } from "@/lib/format";

interface AgingBucketPanelProps {
  buckets: AgingBucketRow[];
  rtsToSlowDead: RtsToSlowDeadSummary;
}

const fmt = new Intl.NumberFormat("id-ID");

const BUCKET_BAR_COLOR: Record<AgingBucketKey, string> = {
  "0-14": "bg-[var(--bos-accent)]",
  "15-30": "bg-info-solid/60",
  "31-60": "bg-warning-solid",
  "61-90": "bg-orange-solid",
  gt90: "bg-neutral-solid",
  never: "bg-danger-solid/80",
};

export function AgingBucketPanel({ buckets, rtsToSlowDead }: AgingBucketPanelProps) {
  const maxPct = Math.max(10, ...buckets.map((b) => b.pctValue));

  return (
    <Card className="py-0">
      <CardContent className="flex h-full flex-col justify-between gap-3 p-4">
        <div>
          <div className="flex items-center justify-between gap-2">
            <InfoTip
              tip="Sebaran nilai modal stok yang masih ada di gudang berdasarkan hari sejak penjualan terakhir."
              className="cursor-help"
            >
              <h2 className="text-[14px] font-semibold text-foreground">
                Umur Stok
              </h2>
            </InfoTip>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {fmt.format(buckets.reduce((s, b) => s + b.skuCount, 0))} SKU
            </span>
          </div>

          <div className="mt-3 space-y-2.5">
            {buckets.map((b) => {
              const barW = Math.max(b.pctValue > 0 ? 3 : 0, (b.pctValue / maxPct) * 100);
              return (
                <div key={b.key} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="font-medium text-foreground" title={b.hint}>
                      {b.label}
                    </span>
                    <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                      {fmt.format(b.skuCount)} SKU · {fmt.format(b.units)} pcs ·{" "}
                      <strong className="text-foreground">Rp {formatRpCompact(b.value)}</strong>{" "}
                      ({b.pctValue.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className={`h-full rounded-full transition-[width] ${BUCKET_BAR_COLOR[b.key]}`}
                      style={{ width: `${barW}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-muted/65 px-3 py-2 text-[11.5px] text-warning">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <RotateCcw className="size-3.5 shrink-0" aria-hidden="true" />
            RTS ke stok lambat/mati (30h)
          </span>
          <span className="shrink-0 whitespace-nowrap font-mono font-semibold tabular-nums">
            {fmt.format(rtsToSlowDead.units)} pcs · Rp {formatRpCompact(rtsToSlowDead.value)}
            {rtsToSlowDead.skuCount > 0 ? ` (${fmt.format(rtsToSlowDead.skuCount)} SKU)` : ""}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
