"use client";

import { Badge } from "@/components/ui/badge";
import type { RopResult } from "./types";

interface SkuReorderHighlightProps {
  item: RopResult;
  doi: number;
}

const fmt = new Intl.NumberFormat("id-ID");

export function SkuReorderHighlight({ item, doi }: SkuReorderHighlightProps) {
  if (item.orderQty > 0) {
    const isDeficitOnly = !item.reorderEnabled || item.pendingOnly;
    const antrePart = item.pendingOrderQty > 0 ? ` · Antre ${fmt.format(item.pendingOrderQty)}` : "";
    return (
      <section
        aria-label="Highlight saran beli"
        className="rounded-2xl border border-danger-border bg-danger-muted p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-danger-solid" aria-hidden="true" />
            <span className="text-[12px] font-semibold text-danger">Saran Beli</span>
          </div>
          <Badge
            variant={isDeficitOnly ? "warning" : "danger"}
            className={`h-5 bg-card/80 px-2 text-[10.5px] ${isDeficitOnly ? "border-warning-border" : "border-danger-border"}`}
          >
            {isDeficitOnly
              ? "Tutup order antre"
              : item.totalStock <= 0
                ? "Stok habis"
                : "Perlu restock"}
          </Badge>
        </div>
        <div className="mt-1.5 font-mono text-[28px] font-bold leading-none tracking-tight text-danger tabular-nums">
          {fmt.format(item.orderQty)} {item.unit}
        </div>
        <p className="mt-2 text-[12px] text-foreground/80">
          {!item.reorderEnabled
            ? `Stop Restock otomatis (spending iklan hari ini Rp 0) — beli pas menutup order pending tanpa forecast (Stok ${fmt.format(item.totalStock)} · PO ${fmt.format(item.poActiveQty)} · Antre ${fmt.format(item.pendingOrderQty)})`
            : item.pendingOnly
              ? `Mode Pending-Only — beli pas menutup order pending tanpa forecast (Stok ${fmt.format(item.totalStock)} · PO ${fmt.format(item.poActiveQty)} · Antre ${fmt.format(item.pendingOrderQty)})`
              : `Stok ${fmt.format(item.totalStock)} · PO aktif ${fmt.format(item.poActiveQty)}${antrePart} · Target ${item.targetDays} hari`}
        </p>
      </section>
    );
  }

  if (!item.reorderEnabled) {
    return (
      <section
        aria-label="Highlight saran beli"
        className="rounded-2xl border border-neutral-border bg-neutral-muted p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-neutral-solid" aria-hidden="true" />
            <span className="text-[12px] font-semibold text-neutral">Saran Beli</span>
          </div>
          <Badge variant="neutral" className="h-5 px-2 text-[10.5px]">
            Stop restock
          </Badge>
        </div>
        <div className="mt-1.5 font-mono text-[26px] font-bold leading-none tracking-tight text-neutral tabular-nums">
          0 {item.unit}
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">
          {item.pendingOrderQty > 0
            ? `Stop Restock otomatis (spending hari ini Rp 0) · Antre ${fmt.format(item.pendingOrderQty)} ${item.unit} sudah tertutup Stok + PO`
            : "Stop Restock otomatis karena spending iklan hari ini Rp 0 (cek otomatis 10:00 & 13:00 WIB)"}
        </p>
      </section>
    );
  }

  let safeHint = "Tidak ada kebutuhan pembelian saat ini";
  if (item.pendingOnly) {
    safeHint =
      item.pendingOrderQty > 0
        ? `Mode Pending-Only — antrean ${fmt.format(item.pendingOrderQty)} ${item.unit} sudah tertutup Stok + PO`
        : "Mode Pending-Only — hanya beli pas jika ada order masuk";
  } else if (item.totalStock <= 0 && item.poActiveQty > 0) {
    safeHint =
      item.pendingOrderQty > 0
        ? `PO berjalan (${fmt.format(item.poActiveQty)} ${item.unit}) cukup menutup ${fmt.format(item.pendingOrderQty)} antre & stok sementara`
        : `Sudah ada PO berjalan (${fmt.format(item.poActiveQty)} ${item.unit}) — tidak perlu buat PO baru`;
  } else if (item.smartAvg > 0) {
    safeHint = `Stok masih cukup untuk sekitar ${doi} hari (titik ROP ${fmt.format(Math.round(item.rop))})`;
  }

  return (
    <section
      aria-label="Highlight saran beli"
      className="rounded-2xl border border-success-border bg-success-muted p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-success-solid" aria-hidden="true" />
          <span className="text-[12px] font-semibold text-success">Saran Beli</span>
        </div>
        <Badge variant="success" className="h-5 border-success-border bg-card/80 px-2 text-[10.5px]">
          Aman
        </Badge>
      </div>
      <div className="mt-1.5 font-mono text-[26px] font-bold leading-none tracking-tight text-success tabular-nums">
        0 {item.unit}
      </div>
      <p className="mt-2 text-[12px] text-foreground/80">{safeHint}</p>
    </section>
  );
}
