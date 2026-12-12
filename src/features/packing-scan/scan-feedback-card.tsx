"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, CheckCircle } from "lucide-react";

export interface ScanFeedbackItem {
  sku: string;
  name: string;
  quantity: number;
}

export interface ScanSuccessData {
  title: string;
  resi: string;
  channel: string;
  warehouse: string;
  badgeLabel?: string;
  badgeVariant?: "success" | "danger" | "warning" | "info";
  items: ScanFeedbackItem[];
}

export function channelBadgeClass(ch: string) {
  if (ch === "scalev") return "bg-primary/10 text-primary";
  if (ch === "shopee" || ch === "shopee_kilat" || ch === "shopee_kilat_unsold") {
    return "bg-orange-muted text-orange";
  }
  if (ch === "tiktok") return "bg-neutral-muted text-neutral";
  return "bg-violet-muted text-violet";
}

export function ScanFeedbackCard({
  success,
  error,
}: {
  success: ScanSuccessData | null;
  error: string | null;
}) {
  if (success) {
    return (
      <Card
        className="rounded-xl border-success-border bg-success-muted/60 animate-in fade-in motion-safe:slide-in-from-top-1"
        role="status"
      >
        <CardContent className="py-3 px-3.5">
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <CheckCircle className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
            <span className="font-semibold text-success text-[13px]">{success.title}</span>
            <Badge className={`${channelBadgeClass(success.channel)} text-[10px] px-1.5 py-0 h-4`}>
              {success.channel}
            </Badge>
            {success.badgeLabel && (
              <Badge variant={success.badgeVariant ?? "neutral"} className="text-[10px] px-1.5 py-0 h-4">
                {success.badgeLabel}
              </Badge>
            )}
          </div>
          <div className="text-[12px] space-y-0.5">
            <p>
              <span className="text-muted-foreground">Resi:</span>{" "}
              <span className="font-mono font-medium">{success.resi}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Gudang:</span> {success.warehouse}
            </p>
            <div className="mt-1.5 space-y-0.5">
              {success.items.map((item, idx) => (
                <p key={`${item.sku}-${idx}`} className="text-[11px]">
                  <span className="font-mono text-primary">{item.sku}</span>
                  <span className="mx-1">—</span>
                  <span>{item.name}</span>
                  <span className="ml-1 font-semibold tabular-nums">×{item.quantity}</span>
                </p>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="rounded-xl border-danger-border bg-danger-muted/60" role="alert">
        <CardContent className="py-3 px-3.5 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" aria-hidden="true" />
          <span className="text-[12px] font-medium text-danger leading-snug">{error}</span>
        </CardContent>
      </Card>
    );
  }

  return null;
}
