"use client";

import { Banknote, Clock3, PackageCheck, Send, UserRound, Warehouse } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export interface ReadySummary {
  orders: number;
  quantity: number;
  cod: number;
  nonCod: number;
  warehouses: [string, number][];
  handlers: [string, number][];
}

const fmt = new Intl.NumberFormat("id-ID");

export function SendReviewSheet({
  open,
  onOpenChange,
  summary,
  sending,
  pullSyncing,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summary: ReadySummary;
  sending: boolean;
  pullSyncing: boolean;
  onSend: (dryRun: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-[480px]">
        <SheetHeader className="border-b border-border">
          <SheetTitle>Tinjau pengiriman ke Mengantar</SheetTitle>
          <SheetDescription>
            Sistem akan memeriksa ulang stok, kodepos, notes, dan mapping CS sebelum membuat order. Order yang tidak lagi lolos akan dikembalikan ke tahap masalahnya.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 overflow-y-auto px-4">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <PackageCheck className="mb-1.5 h-4 w-4 text-success" />
              <p className="text-[11.5px] text-muted-foreground">Order siap</p>
              <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums">{fmt.format(summary.orders)}</p>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <Send className="mb-1.5 h-4 w-4 text-primary" />
              <p className="text-[11.5px] text-muted-foreground">Total barang</p>
              <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums">{fmt.format(summary.quantity)}</p>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <Banknote className="mb-1.5 h-4 w-4 text-warning" />
              <p className="text-[11.5px] text-muted-foreground">COD</p>
              <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums">{fmt.format(summary.cod)}</p>
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3">
              <Banknote className="mb-1.5 h-4 w-4 text-info" />
              <p className="text-[11.5px] text-muted-foreground">Non-COD</p>
              <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums">{fmt.format(summary.nonCod)}</p>
            </div>
          </div>

          <div className="rounded-xl border border-info-border bg-info-muted p-3">
            <div className="flex items-center gap-2 text-info">
              <Clock3 className="h-4 w-4 shrink-0" />
              <p className="text-[12px] font-semibold">Jadwal pickup otomatis</p>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-info/90">
              Input sebelum 16.00 WIB dijadwalkan pickup hari ini. Mulai 16.00 WIB dijadwalkan besok pukul 16.00 WIB.
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-info/80">
              Jika pukul 16.00 kurang dari 90 menit lagi, pickup hari ini otomatis digeser ke 17.00 atau 18.00 agar diterima Mengantar.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl border border-border">
            <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-3 py-2">
              <Warehouse className="h-4 w-4 text-muted-foreground" />
              <p className="text-[12px] font-semibold">Pembagian gudang</p>
            </div>
            <div className="divide-y divide-border">
              {summary.warehouses.map(([warehouse, total]) => (
                <div key={warehouse} className="flex items-center justify-between px-3 py-2 text-[12px]">
                  <span className="truncate">{warehouse}</span>
                  <span className="font-mono font-semibold tabular-nums">{fmt.format(total)} order</span>
                </div>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border">
            <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-3 py-2">
              <UserRound className="h-4 w-4 text-muted-foreground" />
              <p className="text-[12px] font-semibold">Pembagian CS</p>
            </div>
            <div className="divide-y divide-border">
              {summary.handlers.map(([handler, total]) => (
                <div key={handler} className="flex items-center justify-between px-3 py-2 text-[12px]">
                  <span className="truncate">{handler}</span>
                  <span className="font-mono font-semibold tabular-nums">{fmt.format(total)} order</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <SheetFooter className="flex-wrap border-t border-border sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending || pullSyncing}>
            Batal
          </Button>
          <Button
            variant="secondary"
            onClick={() => onSend(true)}
            disabled={sending || pullSyncing || summary.orders === 0}
          >
            <Send className="h-4 w-4" />
            {sending ? "Menguji..." : `Uji ${summary.orders} tanpa kirim`}
          </Button>
          <Button onClick={() => onSend(false)} disabled={sending || pullSyncing || summary.orders === 0}>
            <Send className="h-4 w-4" />
            {sending ? "Mengirim..." : `Kirim ${summary.orders} Order`}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
