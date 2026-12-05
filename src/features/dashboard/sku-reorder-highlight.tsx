"use client";

import { Badge } from "@/components/ui/badge";
import type { RopResult } from "./types";

interface SkuReorderHighlightProps {
  item: RopResult;
  doi: number;
}

const fmt = new Intl.NumberFormat("id-ID");

export function SkuReorderHighlight({ item, doi }: SkuReorderHighlightProps) {
  const committedPo = item.poActiveQty + item.poPendingQty;
  const isIklanMati = item.stage === "IKLAN_MATI";

  if (item.orderQty > 0) {
    const isDeficitOnly = isIklanMati || !item.reorderEnabled || item.pendingOnly;
    const antrePart = item.pendingOrderQty > 0 ? ` · Antre ${fmt.format(item.pendingOrderQty)}` : "";
    return (
      <section
        aria-label="Highlight saran beli"
        className={`rounded-2xl border p-3.5 ${
          isDeficitOnly ? "border-warning-border bg-warning-muted" : "border-danger-border bg-danger-muted"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              className={`size-2 rounded-full ${isDeficitOnly ? "bg-warning-solid" : "bg-danger-solid"}`}
              aria-hidden="true"
            />
            <span className={`text-[12px] font-semibold ${isDeficitOnly ? "text-warning" : "text-danger"}`}>
              Saran Beli
            </span>
          </div>
          <Badge
            variant={isDeficitOnly ? "warning" : "danger"}
            className={`h-5 bg-card/80 px-2 text-[10.5px] ${isDeficitOnly ? "border-warning-border" : "border-danger-border"}`}
          >
            {isDeficitOnly
              ? "Tutup order antre"
              : item.totalStock <= 0
                ? "Stok habis"
                : "Perlu beli"}
          </Badge>
        </div>
        <div
          className={`mt-1.5 font-mono text-[28px] font-bold leading-none tracking-tight tabular-nums ${
            isDeficitOnly ? "text-warning" : "text-danger"
          }`}
        >
          {fmt.format(item.orderQty)} {item.unit}
        </div>
        <p className="mt-2 text-[12px] text-foreground/80">
          {isIklanMati
            ? `Iklan sedang mati — beli pas menutup order pending tanpa forecast (Stok ${fmt.format(item.totalStock)} · PO ${fmt.format(committedPo)} · Antre ${fmt.format(item.pendingOrderQty)})`
            : isDeficitOnly
              ? `Tanpa forecast — beli pas menutup order pending yang sudah masuk (Stok ${fmt.format(item.totalStock)} · PO ${fmt.format(committedPo)} · Antre ${fmt.format(item.pendingOrderQty)})`
              : `Stok ${fmt.format(item.totalStock)} · PO ${fmt.format(committedPo)}${antrePart} · Target ${item.targetDays} hari`}
        </p>
      </section>
    );
  }

  if (isIklanMati) {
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
            Iklan mati
          </Badge>
        </div>
        <div className="mt-1.5 font-mono text-[26px] font-bold leading-none tracking-tight text-neutral tabular-nums">
          0 {item.unit}
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">
          {item.pendingOrderQty > 0
            ? `Iklan sedang mati — antrean ${fmt.format(item.pendingOrderQty)} ${item.unit} sudah tertutup Stok + PO`
            : "Iklan sedang mati — tidak perlu tambah stok"}
        </p>
      </section>
    );
  }

  let safeHint = "Tidak ada kebutuhan pembelian saat ini";
  if (item.pendingOnly || !item.reorderEnabled) {
    safeHint =
      item.pendingOrderQty > 0
        ? `Tanpa forecast — antrean ${fmt.format(item.pendingOrderQty)} ${item.unit} sudah tertutup Stok + PO`
        : "Tanpa forecast — hanya beli pas jika ada order masuk";
  } else if (item.totalStock <= 0 && committedPo > 0) {
    safeHint =
      item.pendingOrderQty > 0
        ? `PO berjalan (${fmt.format(committedPo)} ${item.unit}) cukup menutup ${fmt.format(item.pendingOrderQty)} antre & stok sementara`
        : `Sudah ada PO berjalan (${fmt.format(committedPo)} ${item.unit}) — tidak perlu buat PO baru`;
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
