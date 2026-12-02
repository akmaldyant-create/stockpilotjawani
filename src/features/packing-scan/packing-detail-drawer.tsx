"use client";

import { Copy, Replace } from "lucide-react";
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
  summarizeHistoryItems,
} from "./history-formatters";

export interface ScannedItem {
  id: string;
  quantity: number;
  product: { sku: string; name: string };
  originalProduct: { sku: string; name: string } | null;
  originalProductId: string | null;
}

export interface ScannedOrder {
  id: string;
  resi: string;
  channel: string;
  orderDate: string;
  scannedAt: string | null;
  packedByName: string | null;
  warehouse: { name: string };
  items: ScannedItem[];
}

interface PackingDetailDrawerProps {
  order: ScannedOrder | null;
  onClose: () => void;
}

export function PackingDetailDrawer({ order, onClose }: PackingDetailDrawerProps) {
  const hasSwap = order ? order.items.some((item) => Boolean(item.originalProductId)) : false;
  const scannedDt = order ? formatHistoryDateTime(order.scannedAt) : null;
  const summary = order ? summarizeHistoryItems(order.items) : null;

  const copyResi = async (resi: string) => {
    try {
      await navigator.clipboard.writeText(resi);
      toast.success("Resi disalin");
    } catch {
      toast.error("Gagal menyalin resi");
    }
  };

  return (
    <Sheet open={Boolean(order)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {order && scannedDt && summary && (
          <>
            <SheetHeader className="border-b border-border pb-3">
              {hasSwap && (
                <div className="flex flex-wrap items-center gap-1.5 pr-7">
                  <Badge variant="violet" className="gap-1 text-[11px]">
                    <Replace className="size-3" aria-hidden="true" />
                    Ganti produk
                  </Badge>
                </div>
              )}
              <div className="flex items-center gap-2 pr-7">
                <SheetTitle className="font-mono text-[16px] font-semibold tracking-tight break-all">
                  {order.resi}
                </SheetTitle>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Salin resi ${order.resi}`}
                  title="Salin resi"
                  onClick={() => void copyResi(order.resi)}
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
              <SheetDescription className="text-[12.5px]">
                {formatChannelLabel(order.channel)} · {order.warehouse.name}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-4 px-4 py-3 text-[13px]">
              <section className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-background/50 p-3 text-[12.5px]">
                <div>
                  <p className="text-[11px] text-muted-foreground">Waktu scan</p>
                  <p className="mt-0.5 font-medium tabular-nums text-foreground">{scannedDt.full}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Gudang</p>
                  <p className="mt-0.5 font-medium text-foreground">{order.warehouse.name}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Channel</p>
                  <p className="mt-0.5 font-medium text-foreground">{formatChannelLabel(order.channel)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Packer</p>
                  <p className="mt-0.5 font-medium text-foreground">{order.packedByName ?? "—"}</p>
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-medium text-muted-foreground">Daftar Produk</h3>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {order.items.length} SKU · {summary.totalQty} pcs
                  </span>
                </div>
                <div className="divide-y divide-border rounded-xl border border-border bg-card">
                  {order.items.map((item) => (
                    <div key={item.id} className="space-y-1.5 px-3 py-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-mono text-[12px] font-medium text-[var(--bos-accent)]">
                            {item.product.sku}
                          </p>
                          <p className="mt-0.5 text-[13px] font-medium text-foreground break-words">
                            {item.product.name}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[12.5px] font-semibold tabular-nums text-foreground">
                          ×{item.quantity}
                        </span>
                      </div>
                      {item.originalProduct && (
                        <div className="rounded-lg border border-violet-border bg-violet-muted/50 px-2.5 py-1.5 text-[11.5px] text-foreground">
                          <span className="text-muted-foreground">Produk asal: </span>
                          <span className="font-mono line-through">{item.originalProduct.sku}</span>
                          <span className="text-muted-foreground"> · {item.originalProduct.name}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
