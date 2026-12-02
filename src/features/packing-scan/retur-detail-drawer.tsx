"use client";

import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  formatChannelLabel,
  formatHistoryDateTime,
  getClaimDisplayMeta,
  getReturnReceiptMeta,
  getReturnSlaInfo,
  summarizeHistoryItems,
  type ReturnCondition,
  type ReturnSlaTone,
} from "./history-formatters";

export interface ReturnRow {
  kind: "received" | "pending";
  id: string;
  resi: string;
  channel: string;
  warehouseName: string;
  createdAt: string;
  condition: ReturnCondition | null;
  packedByName: string | null;
  notes: string | null;
  claimStatus: string | null;
  items: { sku: string; name: string; quantity: number }[];
}

interface ReturDetailDrawerProps {
  row: ReturnRow | null;
  onClose: () => void;
}

const SLA_TEXT_CLASSES: Record<ReturnSlaTone, string> = {
  success: "text-success",
  warning: "text-warning",
  orange: "text-orange",
  danger: "text-danger",
};

export function ReturDetailDrawer({ row, onClose }: ReturDetailDrawerProps) {
  const receipt = row ? getReturnReceiptMeta(row.kind, row.condition) : null;
  const claim = row ? getClaimDisplayMeta(row.channel, row.claimStatus) : null;
  const sla = row ? getReturnSlaInfo(row.createdAt) : null;
  const dt = row ? formatHistoryDateTime(row.createdAt) : null;
  const summary = row ? summarizeHistoryItems(row.items) : null;

  const copyResi = async (resi: string) => {
    try {
      await navigator.clipboard.writeText(resi);
      toast.success("Resi disalin");
    } catch {
      toast.error("Gagal menyalin resi");
    }
  };

  return (
    <Sheet open={Boolean(row)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {row && receipt && claim && sla && dt && summary && (
          <>
            <SheetHeader className="border-b border-border pb-3">
              <div className="flex flex-wrap items-center gap-1.5 pr-7">
                <Badge variant={receipt.variant} className="text-[11px]">
                  {receipt.label}
                </Badge>
                {claim.kind === "badge" && (
                  <Badge variant={claim.variant} className="text-[11px]">
                    Klaim: {claim.label}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2 pr-7">
                <SheetTitle className="font-mono text-[16px] font-semibold tracking-tight break-all">
                  {row.resi}
                </SheetTitle>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Salin resi ${row.resi}`}
                  title="Salin resi"
                  onClick={() => void copyResi(row.resi)}
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
              <SheetDescription className="text-[12.5px]">
                {formatChannelLabel(row.channel)} · {row.warehouseName}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-4 px-4 py-3 text-[13px]">
              <section className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-background/50 p-3 text-[12.5px]">
                <div>
                  <p className="text-[11px] text-muted-foreground">Waktu</p>
                  <p className="mt-0.5 font-medium tabular-nums text-foreground">{dt.full}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">SLA</p>
                  <p className={`mt-0.5 font-medium tabular-nums ${SLA_TEXT_CLASSES[sla.tone]}`}>
                    {sla.label}{" "}
                    <span className="font-normal text-muted-foreground">(batas 7 hari)</span>
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Status klaim</p>
                  <p className="mt-0.5 font-medium text-foreground">{claim.label}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Diproses oleh</p>
                  <p className="mt-0.5 font-medium text-foreground">{row.packedByName ?? "—"}</p>
                </div>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-[12px] font-medium text-muted-foreground">Catatan</h3>
                <div className="rounded-xl border border-border bg-card px-3 py-2.5">
                  {row.notes ? (
                    <p className="whitespace-pre-wrap break-words text-[12.5px] text-foreground">
                      {row.notes}
                    </p>
                  ) : (
                    <p className="text-[12.5px] text-muted-foreground">Tidak ada catatan</p>
                  )}
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-medium text-muted-foreground">Daftar Produk</h3>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {row.items.length} SKU · {summary.totalQty} pcs
                  </span>
                </div>
                {row.items.length === 0 ? (
                  <div className="rounded-xl border border-border bg-card px-3 py-3 text-[12.5px] text-muted-foreground">
                    Belum ada rincian produk
                  </div>
                ) : (
                  <div className="divide-y divide-border rounded-xl border border-border bg-card">
                    {row.items.map((item, idx) => (
                      <div key={`${item.sku}-${idx}`} className="flex items-start justify-between gap-3 px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="font-mono text-[12px] font-medium text-[var(--bos-accent)]">
                            {item.sku}
                          </p>
                          <p className="mt-0.5 text-[13px] font-medium text-foreground break-words">
                            {item.name}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[12.5px] font-semibold tabular-nums text-foreground">
                          ×{item.quantity}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
