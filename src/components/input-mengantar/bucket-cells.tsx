"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRp } from "@/lib/format";
import {
  mismatchSkuLabel,
  parseShortages,
  scoreTier,
  shortWarehouseName,
  type Row,
} from "./types";

/** Badge status skor COD penerima (di-cache saat proses Tarik Order). */
export function ReceiverScoreCell({ r }: { r: Row }) {
  if (!r.receiverScoreCheckedAt) {
    return <Badge variant="neutral">Belum dicek</Badge>;
  }
  if (!r.receiverScoreTotal) {
    return <Badge variant="neutral">Belum ada histori</Badge>;
  }
  return (
    <div className="flex flex-col items-start gap-0.5">
      <Badge variant={scoreTier(r.receiverScoreRate)} className="font-mono tabular-nums">
        {r.receiverScoreRate?.toFixed(1)}/10
      </Badge>
      <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
        {r.receiverScoreTotal} order
        {r.receiverScoreRts ? ` · ${r.receiverScoreRts} RTS` : ""}
        {r.receiverScoreUndelivered ? ` · ${r.receiverScoreUndelivered} gagal` : ""}
      </span>
    </div>
  );
}

/** Badge metode pembayaran + nominal COD bila metode COD. */
export function PaymentBadge({ paymentMethod, codAmount }: { paymentMethod: string | null; codAmount: number }) {
  const isCod = paymentMethod === "cod";
  return (
    <div className="flex flex-col items-start gap-0.5">
      <Badge variant={isCod ? "warning" : "info"}>{isCod ? "COD" : "Non-COD"}</Badge>
      {isCod && codAmount > 0 ? (
        <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
          Rp {formatRp(codAmount)}
        </span>
      ) : null}
    </div>
  );
}

/** Isian kodepos dengan saran kandidat kelurahan/kecamatan. */
export function KodeposAutocomplete({
  value,
  candidates,
  onChange,
  ariaLabel,
}: {
  value: string;
  candidates: Row["kodeposCandidates"];
  onChange: (v: string) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const matchesExactCandidate = candidates.some((c) => c.kodepos === value);
  const filtered = value && !matchesExactCandidate
    ? candidates.filter((c) => c.kodepos.startsWith(value))
    : candidates;

  return (
    <div className="relative">
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="kodepos"
        aria-label={ariaLabel}
        inputMode="numeric"
        className="h-8 w-[96px] font-mono text-[12px]"
      />
      {open && filtered.length > 0 && (
        <div className="absolute z-30 mt-1 max-h-44 w-72 overflow-y-auto rounded-lg border border-border bg-popover py-1 shadow-md">
          {filtered.map((c) => (
            <button
              key={`${c.kodepos}-${c.kelurahan}`}
              type="button"
              className={`block w-full px-2.5 py-1.5 text-left text-[11.5px] hover:bg-muted ${
                c.kodepos === value ? "bg-[var(--bos-accent-bg)]/60" : ""
              }`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(c.kodepos);
                setOpen(false);
              }}
            >
              <span className="font-mono font-medium text-popover-foreground">{c.kodepos}</span>
              <span className="text-muted-foreground"> — {c.kelurahan}, {c.kecamatan}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tampilan rincian masalah stok atau tombol pindah gudang / pemetaan per baris. */
export function StockIssueCell({
  row,
  groupSku,
  fixingId,
  onRequestFixGudang,
}: {
  row: Row;
  groupSku?: string;
  fixingId: string | null;
  onRequestFixGudang: (row: Row, targetWarehouse: string) => void;
}) {
  const shortages = parseShortages(row.validationNote).filter((s) => !groupSku || s.sku === groupSku);
  if (shortages.length > 0) {
    return (
      <div className="flex flex-col gap-1 whitespace-normal">
        {shortages.map((s) => (
          <div key={`${s.sku}-${s.warehouse}`} className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="font-medium text-foreground">Gudang {s.warehouse}</span>
            <span className="text-muted-foreground">·</span>
            <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
              Butuh {s.needed}
            </span>
            <Badge
              variant={s.available === 0 ? "danger" : "warning"}
              className="font-mono text-[11px] tabular-nums"
            >
              Stok {s.available}
            </Badge>
          </div>
        ))}
      </div>
    );
  }

  if (row.needsReviewReason === "gudang_mismatch") {
    const sourceWarehouse = shortWarehouseName(row.origin);
    const skuLabel = mismatchSkuLabel(row.validationNote);
    return (
      <div className="flex flex-col items-start gap-1.5 whitespace-normal">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="warning" className="text-[11px]">Salah gudang</Badge>
          <span className="font-mono text-[11px] text-muted-foreground">{skuLabel}</span>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7 shrink-0 px-2.5 text-[11.5px] font-medium"
          disabled={fixingId === row.scalevOrderId || !row.suggestedWarehouse}
          onClick={() => row.suggestedWarehouse && onRequestFixGudang(row, row.suggestedWarehouse)}
        >
          {fixingId === row.scalevOrderId
            ? "..."
            : `Pindah ${sourceWarehouse} → ${row.suggestedWarehouse ?? "-"}`}
        </Button>
      </div>
    );
  }

  if (row.needsReviewReason === "origin_unrecognized") {
    return (
      <div className="flex flex-col gap-1.5 whitespace-normal">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="danger" className="text-[11px]">Gudang tak dikenal</Badge>
          <span className="font-mono text-[11px] text-muted-foreground">{row.origin ?? "-"}</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {["Kediri", "Bogor", "Depok"].map((wh) => (
            <Button
              key={wh}
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-[11.5px]"
              disabled={fixingId === row.scalevOrderId}
              onClick={() => onRequestFixGudang(row, wh)}
            >
              {wh}
            </Button>
          ))}
        </div>
      </div>
    );
  }

  if (row.needsReviewReason === "unmapped_item") {
    return (
      <div className="flex items-start justify-between gap-2 whitespace-normal">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <Badge variant="warning" className="text-[11px]">Belum dipetakan</Badge>
          <span className="text-[11.5px] leading-snug text-muted-foreground">{row.validationNote}</span>
        </div>
        <Link
          href="/mapping"
          className={buttonVariants({ size: "sm", variant: "outline", className: "h-7 shrink-0 px-2.5 text-[11.5px]" })}
        >
          Buka Pemetaan
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-1 whitespace-normal">
      <Badge variant="danger" className="text-[11px]">Perlu cek</Badge>
      <span className="text-[11.5px] leading-snug text-muted-foreground">
        {row.validationNote ?? "Menunggu stok tersedia sesuai urutan prioritas."}
      </span>
    </div>
  );
}

/** Kerangka muat tabel yang tenang sesuai Quiet Chrome. */
export function TableSkeleton({ rows = 5, withToolbar = true }: { rows?: number; withToolbar?: boolean }) {
  return (
    <div className="min-w-0" aria-busy="true" aria-label="Memuat data">
      {withToolbar && (
        <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-3.5 py-2.5">
          <div className="h-8 w-64 animate-pulse rounded-lg bg-muted" />
          <div className="h-8 w-36 animate-pulse rounded-lg bg-muted" />
          <div className="ml-auto h-4 w-16 animate-pulse rounded bg-muted" />
        </div>
      )}
      <div className="divide-y divide-border">
        <div className="flex items-center gap-4 bg-muted/70 px-3.5 py-2.5">
          <div className="h-3.5 w-20 rounded bg-border/60" />
          <div className="h-3.5 w-28 rounded bg-border/60" />
          <div className="h-3.5 w-32 rounded bg-border/60" />
          <div className="ml-auto h-3.5 w-16 rounded bg-border/60" />
        </div>
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-3.5 py-3">
            <div className="h-4 w-24 animate-pulse rounded bg-muted" />
            <div className="h-4 w-32 animate-pulse rounded bg-muted" />
            <div className="h-4 w-40 flex-1 animate-pulse rounded bg-muted" />
            <div className="h-5 w-16 animate-pulse rounded-full bg-muted" />
            <div className="h-4 w-10 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}
