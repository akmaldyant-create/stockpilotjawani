"use client";

import { AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PoOverrideEvaluation } from "@/domains/rop/po-override";
import { formatRp } from "@/lib/format";

interface PoOverrideWarningProps {
  evaluation: PoOverrideEvaluation;
  reason: string;
  requester: string;
  onReasonChange: (value: string) => void;
  onRequesterChange: (value: string) => void;
}

const PRESET_REASONS = [
  "Naik budget iklan",
  "Permintaan advertiser",
  "Stok varian utama",
] as const;

const fmt = new Intl.NumberFormat("id-ID");

export function PoOverrideWarning({
  evaluation,
  reason,
  requester,
  onReasonChange,
  onRequesterChange,
}: PoOverrideWarningProps) {
  if (!evaluation.isOverride) return null;

  const shownItems = evaluation.overrideItems.slice(0, 4);
  const extraCount = evaluation.overrideItems.length - shownItems.length;

  return (
    <div
      role="alert"
      className="mb-3 rounded-xl border border-danger-border bg-danger-muted p-3.5 text-danger"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-semibold text-danger">
              Melebihi Saran ROP (Override PO)
            </p>
            <span className="font-mono text-[11px] font-semibold tabular-nums text-danger">
              +{fmt.format(evaluation.totalExcess)} pcs
              {evaluation.totalExcessValue > 0 ? ` · Rp ${formatRp(evaluation.totalExcessValue)}` : ""}
            </span>
          </div>
          <p className="mt-0.5 text-[11.5px] text-foreground/80">
            {shownItems
              .map((it) => `${it.sku} (${fmt.format(it.requestedQty)} vs saran ${fmt.format(it.suggestedQty)})`)
              .join(", ")}
            {extraCount > 0 ? ` +${extraCount} SKU lainnya` : ""}
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="po-override-reason" className="text-[11.5px] font-medium text-foreground">
            Alasan Override <span className="text-danger">*</span>
          </Label>
          <Input
            id="po-override-reason"
            placeholder="cth. Naik budget iklan minggu ini"
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            className="h-9 bg-card text-[12.5px]"
          />
          <div className="flex flex-wrap gap-1 pt-0.5">
            {PRESET_REASONS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onReasonChange(preset)}
                className="rounded-md border border-danger-border bg-card px-2 py-0.5 text-[10.5px] font-medium text-foreground transition-colors hover:bg-secondary"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="po-override-requester" className="text-[11.5px] font-medium text-foreground">
            Nama Peminta <span className="text-danger">*</span>
          </Label>
          <Input
            id="po-override-requester"
            placeholder="Nama PIC / Advertiser"
            value={requester}
            onChange={(e) => onRequesterChange(e.target.value)}
            className="h-9 bg-card text-[12.5px]"
          />
        </div>
      </div>
    </div>
  );
}
