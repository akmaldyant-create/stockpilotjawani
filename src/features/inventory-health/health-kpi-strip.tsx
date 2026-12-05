"use client";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import type { HealthKpis } from "@/domains/inventory-health/types";
import { formatRpCompact } from "@/lib/format";

interface HealthKpiStripProps {
  kpis: HealthKpis;
  rangeDays: number;
}

const fmt = new Intl.NumberFormat("id-ID");

function DeltaBadge({
  delta,
  unit,
  lowerIsBetter,
}: {
  delta: number | null;
  unit: string;
  lowerIsBetter: boolean;
}) {
  if (delta === null || Math.abs(delta) < 0.1) {
    return null;
  }
  const isGood = lowerIsBetter ? delta < 0 : delta > 0;
  const Icon = delta > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${
        isGood
          ? "border-success-border bg-success-muted text-success"
          : "border-danger-border bg-danger-muted text-danger"
      }`}
    >
      <Icon className="size-3" aria-hidden="true" />
      {delta > 0 ? "+" : ""}
      {delta.toFixed(1)}
      {unit}
    </span>
  );
}

export function HealthKpiStrip({ kpis, rangeDays }: HealthKpiStripProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Card className="py-0">
        <CardContent className="flex h-full flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <InfoTip
              tip="Persentase nilai PO yang sudah matang (>=14 hari sejak diterima dalam jendela 30 hari) namun terjual di bawah 50%. Target sehat: < 10%."
              className="cursor-help"
            >
              <span className="whitespace-nowrap text-[12px] font-medium text-muted-foreground">
                PO Nyangkut
              </span>
            </InfoTip>
            <DeltaBadge delta={kpis.poStuckDelta} unit="%" lowerIsBetter />
          </div>
          <p
            className={`mt-1.5 font-mono text-[22px] font-semibold tracking-tight tabular-nums ${
              kpis.poStuckPct > 10 ? "text-danger" : "text-foreground"
            }`}
          >
            {kpis.poStuckPct.toFixed(1)}%
          </p>
          <p className="mt-1 truncate font-mono text-[11px] leading-snug text-muted-foreground tabular-nums">
            Rp {formatRpCompact(kpis.poStuckValue)} / Rp {formatRpCompact(kpis.poMaturedValue)} · Target &lt;10%
          </p>
        </CardContent>
      </Card>

      <Card className="py-0">
        <CardContent className="flex h-full flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <InfoTip
              tip="Persentase nilai PO (non-batal) 30 hari terakhir yang dibuat di atas saran ROP sistem atau tanpa riwayat penjualan 7 hari sebelumnya."
              className="cursor-help"
            >
              <span className="whitespace-nowrap text-[12px] font-medium text-muted-foreground">
                PO Override
              </span>
            </InfoTip>
            <DeltaBadge delta={kpis.poOverrideDelta} unit="%" lowerIsBetter />
          </div>
          <p
            className={`mt-1.5 font-mono text-[22px] font-semibold tracking-tight tabular-nums ${
              kpis.poOverridePct > 15 ? "text-warning" : "text-foreground"
            }`}
          >
            {kpis.poOverridePct.toFixed(1)}%
          </p>
          <p className="mt-1 truncate font-mono text-[11px] leading-snug text-muted-foreground tabular-nums">
            {fmt.format(kpis.poOverrideCount)}/{fmt.format(kpis.poTotalCount)} PO · Rp {formatRpCompact(kpis.poOverrideValue)}
          </p>
        </CardContent>
      </Card>

      <Card className="py-0">
        <CardContent className="flex h-full flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <InfoTip
              tip={`Tingkat ketersediaan pesanan produk WINNING & cepat (>=3 pcs/hr) dalam ${rangeDays} hari terakhir, beserta estimasi margin hilang (asumsi 35% margin) akibat hari stok 0.`}
              className="cursor-help"
            >
              <span className="whitespace-nowrap text-[12px] font-medium text-muted-foreground">
                Fill Rate Winning
              </span>
            </InfoTip>
            <DeltaBadge delta={kpis.fillRateDelta} unit="%" lowerIsBetter={false} />
          </div>
          <p
            className={`mt-1.5 font-mono text-[22px] font-semibold tracking-tight tabular-nums ${
              kpis.fillRateWinningPct < 90 ? "text-warning" : "text-success"
            }`}
          >
            {kpis.fillRateWinningPct.toFixed(1)}%
          </p>
          <p className="mt-1 truncate font-mono text-[11px] leading-snug text-muted-foreground tabular-nums">
            Hilang Rp {formatRpCompact(kpis.estLostMargin)} · Semua {kpis.fillRateAllPct.toFixed(0)}%
          </p>
        </CardContent>
      </Card>

      <Card className="py-0">
        <CardContent className="flex h-full flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <InfoTip
              tip="Days Inventory Outstanding (DIO) khusus stok aktif: berapa hari modal stok aktif berputar menjadi penjualan. Target sehat: 7–12 hari."
              className="cursor-help"
            >
              <span className="whitespace-nowrap text-[12px] font-medium text-muted-foreground">
                DIO Stok Aktif
              </span>
            </InfoTip>
            <DeltaBadge delta={kpis.dioDelta} unit="h" lowerIsBetter />
          </div>
          <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight text-foreground tabular-nums">
            {kpis.dioActiveDays.toFixed(1)}{" "}
            <span className="font-sans text-[12px] font-medium text-muted-foreground">
              hari
            </span>
          </p>
          <p className="mt-1 truncate font-mono text-[11px] leading-snug text-muted-foreground tabular-nums">
            Aktif Rp {formatRpCompact(kpis.activeStockValue)} · Target 7–12h
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
