"use client";

import { Badge } from "@/components/ui/badge";
import { InfoTip } from "@/components/info-tip";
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
    const detailTip = isIklanMati
      ? "Iklan sedang mati — beli pas menutup kekurangan order pending tanpa forecast"
      : isDeficitOnly
        ? "Tanpa forecast — beli pas menutup kekurangan order pending"
        : `Stok ${fmt.format(item.totalStock)} · PO ${fmt.format(committedPo)}${antrePart} · Target ${item.targetDays} hari`;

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
          <InfoTip tip={detailTip} side="left" className="cursor-help">
            <Badge
              variant={isDeficitOnly ? "warning" : "danger"}
              className={`h-5 bg-card/80 px-2 text-[10.5px] ${isDeficitOnly ? "border-warning-border" : "border-danger-border"}`}
            >
              {isDeficitOnly
                ? "Tutup antre"
                : item.totalStock <= 0
                  ? "Stok habis"
                  : "Perlu beli"}
            </Badge>
          </InfoTip>
        </div>
        <div
          className={`mt-1.5 font-mono text-[28px] font-bold leading-none tracking-tight tabular-nums ${
            isDeficitOnly ? "text-warning" : "text-danger"
          }`}
        >
          {fmt.format(item.orderQty)} {item.unit}
        </div>
        <p className="mt-1.5 text-[11.5px] text-foreground/75">
          {isDeficitOnly
            ? "Beli pas tutup order antre"
            : `Target stok ${item.targetDays} hari`}
        </p>
      </section>
    );
  }

  if (isIklanMati) {
    const detailTip =
      item.pendingOrderQty > 0
        ? `Iklan sedang mati — antrean ${fmt.format(item.pendingOrderQty)} ${item.unit} sudah tertutup Stok + PO`
        : "Iklan sedang mati — tidak membuat forecast stok";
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
          <InfoTip tip={detailTip} side="left" className="cursor-help">
            <Badge variant="neutral" className="h-5 px-2 text-[10.5px]">
              Iklan mati
            </Badge>
          </InfoTip>
        </div>
        <div className="mt-1.5 font-mono text-[26px] font-bold leading-none tracking-tight text-neutral tabular-nums">
          0 {item.unit}
        </div>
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
        <InfoTip tip={safeHint} side="left" className="cursor-help">
          <Badge variant="success" className="h-5 border-success-border bg-card/80 px-2 text-[10.5px]">
            Aman
          </Badge>
        </InfoTip>
      </div>
      <div className="mt-1.5 font-mono text-[26px] font-bold leading-none tracking-tight text-success tabular-nums">
        0 {item.unit}
      </div>
      {item.smartAvg > 0 && !item.pendingOnly && item.reorderEnabled && (
        <p className="mt-1.5 text-[11.5px] text-foreground/75">
          Cukup ~{doi} hari
        </p>
      )}
    </section>
  );
}
