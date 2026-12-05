"use client";

import Link from "next/link";
import {
  Bell,
  CheckCircle2,
  Lightbulb,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import { formatRp } from "@/lib/format";
import type { DashboardSummary } from "@/domains/rop/dashboard-metrics";
import type { DashboardFilterTab } from "./types";

interface DashboardKpiStripProps {
  summary: DashboardSummary;
  activeTab: DashboardFilterTab;
  showCost: boolean;
  canViewHealth?: boolean;
  onSelectTab: (tab: DashboardFilterTab) => void;
}

const fmt = new Intl.NumberFormat("id-ID");

const SEGMENT_COLORS: Record<"healthy" | "slow" | "deadstock", string> = {
  healthy: "bg-[var(--bos-accent)]",
  slow: "bg-warning-solid",
  deadstock: "bg-neutral-solid/65",
};

const SEGMENT_TAB: Record<"healthy" | "slow" | "deadstock", DashboardFilterTab> = {
  healthy: "healthy",
  slow: "slow",
  deadstock: "deadstock",
};

export function DashboardKpiStrip({
  summary,
  activeTab,
  showCost,
  canViewHealth = false,
  onSelectTab,
}: DashboardKpiStripProps) {
  const slowPct = showCost
    ? summary.composition.find((c) => c.key === "slow")?.pctByValue ?? 0
    : summary.composition.find((c) => c.key === "slow")?.pctByUnits ?? 0;

  const deadPct = showCost
    ? summary.composition.find((c) => c.key === "deadstock")?.pctByValue ?? 0
    : summary.composition.find((c) => c.key === "deadstock")?.pctByUnits ?? 0;

  const kpiButtons: {
    tab: DashboardFilterTab;
    label: string;
    dot: string;
    count: number;
    sub: string;
    badge?: string;
    noHpp?: number;
  }[] = [
    {
      tab: "alert",
      label: "Perlu Beli",
      dot: "bg-danger-solid",
      count: summary.alertCount,
      sub: showCost
        ? summary.alertCount > 0
          ? `Est. modal Rp ${formatRp(summary.alertValue)}`
          : "Stok tercukupi"
        : `${fmt.format(summary.alertCount)} SKU di bawah ROP`,
      badge:
        summary.outOfStockCount > 0
          ? `${fmt.format(summary.outOfStockCount)} habis`
          : undefined,
      noHpp: showCost ? summary.alertNoHpp : 0,
    },
    {
      tab: "slow",
      label: "Lambat Laku",
      dot: "bg-warning-solid",
      count: summary.slowMovingCount,
      sub: showCost
        ? summary.slowMovingCount > 0
          ? `Rp ${formatRp(summary.slowValue)} (${slowPct}% stok)`
          : "Tidak ada stok menumpuk"
        : `${fmt.format(summary.slowUnits)} unit (${slowPct}%)`,
      noHpp: showCost ? summary.slowNoHpp : 0,
    },
    {
      tab: "deadstock",
      label: "Dead Stock",
      dot: "bg-neutral-solid",
      count: summary.deadstockCount,
      sub: showCost
        ? summary.deadstockCount > 0
          ? `Rp ${formatRp(summary.deadstockValue)} (${deadPct}% stok)`
          : "Tidak ada modal mati"
        : `${fmt.format(summary.deadstockUnits)} unit (${deadPct}%)`,
      noHpp: showCost ? summary.deadstockNoHpp : 0,
    },
  ];

  const anomalies: {
    tab: DashboardFilterTab;
    label: string;
    desc: string;
    count: number;
    icon: LucideIcon;
    toneClass: string;
  }[] = [
    {
      tab: "spike",
      label: "Lonjakan penjualan",
      desc: "Jualan 3 hari terakhir > 1,5× rata-rata",
      count: summary.velocitySpikeCount,
      icon: TrendingUp,
      toneClass: "bg-orange-muted text-orange border-orange-border",
    },
    {
      tab: "adoff",
      label: "Diduga iklan mati",
      desc: "3 hari 0 jualan tetapi stok masih tersedia",
      count: summary.adOffCount,
      icon: Lightbulb,
      toneClass: "bg-warning-muted text-warning border-warning-border",
    },
    {
      tab: "resume",
      label: "Iklan mati masih laku",
      desc: "Iklan sedang mati namun masih ada order baru",
      count: summary.resumeHintCount,
      icon: Bell,
      toneClass: "bg-info-muted text-info border-info-border",
    },
  ];

  const activeAnomalies = anomalies.filter((a) => a.count > 0);

  return (
    <div className="flex flex-col gap-3">
      {/* Baris 1: 4 Kartu KPI */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* Kartu 1: Total Nilai Stok */}
        <Card className="py-0">
          <CardContent className="flex h-full flex-col justify-between p-4">
            <div className="flex items-center justify-between gap-1.5">
              <InfoTip
                tip={
                  showCost
                    ? "Total valuasi seluruh stok fisik di semua gudang berdasarkan HPP aktif."
                    : "Jumlah total unit stok fisik yang tercatat di semua gudang."
                }
                className="cursor-help"
              >
                <span className="text-[12px] font-medium text-muted-foreground">
                  {showCost ? "Total Nilai Stok" : "Total Stok Gudang"}
                </span>
              </InfoTip>
            </div>
            <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight text-foreground tabular-nums">
              {showCost
                ? `Rp ${formatRp(summary.totalStockValue)}`
                : `${fmt.format(summary.totalUnits)} unit`}
            </p>
            <p className="mt-1 font-mono text-[11px] leading-snug text-muted-foreground tabular-nums">
              {fmt.format(summary.totalUnits)} unit · {fmt.format(summary.totalMonitored)} SKU
              {showCost && summary.totalNoHpp > 0 ? (
                <span className="text-warning"> · {summary.totalNoHpp} tanpa HPP</span>
              ) : null}
            </p>
          </CardContent>
        </Card>

        {/* Kartu 2-4: Filter Interaktif */}
        {kpiButtons.map((k) => {
          const isActive = activeTab === k.tab;
          return (
            <button
              key={k.tab}
              type="button"
              onClick={() => onSelectTab(k.tab)}
              aria-pressed={isActive}
              className={`flex flex-col justify-between rounded-2xl border p-4 text-left shadow-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                isActive
                  ? "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)]/55"
                  : "border-border bg-card hover:bg-secondary/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                  <span className={`size-2 shrink-0 rounded-full ${k.dot}`} aria-hidden="true" />
                  {k.label}
                </span>
                {k.badge ? (
                  <span className="rounded-full border border-danger-border bg-danger-muted px-2 py-0.5 font-mono text-[10.5px] font-semibold text-danger tabular-nums">
                    {k.badge}
                  </span>
                ) : null}
              </div>
              <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight text-foreground tabular-nums">
                {fmt.format(k.count)}{" "}
                <span className="font-sans text-[12px] font-medium text-muted-foreground">
                  SKU
                </span>
              </p>
              <p className="mt-1 font-mono text-[11px] leading-snug text-muted-foreground tabular-nums">
                {k.sub}
                {k.noHpp && k.noHpp > 0 ? (
                  <span className="text-warning"> · {k.noHpp} tanpa HPP</span>
                ) : null}
              </p>
            </button>
          );
        })}
      </div>

      {/* Baris 2: Komposisi Modal + Sinyal Anomali */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <Card className="py-0 lg:col-span-7">
          <CardContent className="flex h-full flex-col justify-between gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <InfoTip
                tip="Proporsi stok yang berputar sehat vs yang tertahan di produk lambat laku atau dead stock. Klik segmen untuk memfilter tabel."
                className="cursor-help"
              >
                <h2 className="text-[13.5px] font-semibold text-foreground">
                  {showCost ? "Komposisi Nilai Modal Stok" : "Komposisi Unit Stok"}
                </h2>
              </InfoTip>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {fmt.format(Math.max(0, summary.totalMonitored - summary.inactiveCount))} SKU aktif
                </span>
                {canViewHealth && (
                  <Link
                    href="/kesehatan-stok"
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background/70 px-2 py-1 text-[11px] font-medium text-[var(--bos-accent)] transition-colors hover:bg-secondary"
                  >
                    Lihat tren harian →
                  </Link>
                )}
              </div>
            </div>

            <div
              className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-secondary"
              aria-label="Distribusi komposisi stok"
            >
              {summary.composition.map((seg) => {
                const widthPct = showCost ? seg.pctByValue : seg.pctByUnits;
                if (widthPct <= 0) return null;
                return (
                  <div
                    key={seg.key}
                    className={`h-full transition-[width] ${SEGMENT_COLORS[seg.key]}`}
                    style={{ width: `${widthPct}%` }}
                    title={`${seg.label}: ${widthPct}%`}
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {summary.composition.map((seg) => {
                const pctVal = showCost ? seg.pctByValue : seg.pctByUnits;
                const targetTab = SEGMENT_TAB[seg.key];
                const isSelected = activeTab === targetTab;
                return (
                  <button
                    key={seg.key}
                    type="button"
                    onClick={() => onSelectTab(targetTab)}
                    className={`rounded-xl border px-2 py-2 text-left transition-colors ${
                      isSelected
                        ? "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)]/50"
                        : "border-border/70 bg-background/40 hover:bg-secondary/60"
                    }`}
                  >
                    <div className="flex min-w-0 items-center justify-between gap-1">
                      <span className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium text-muted-foreground">
                        <span className={`size-1.5 shrink-0 rounded-full ${SEGMENT_COLORS[seg.key]}`} />
                        <span className="truncate">{seg.label}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] font-semibold text-foreground tabular-nums">
                        {pctVal}%
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                      {showCost
                        ? `Rp ${formatRp(seg.value)}`
                        : `${fmt.format(seg.units)} unit`}
                    </p>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card className="py-0 lg:col-span-5">
          <CardContent className="flex h-full flex-col justify-between gap-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-foreground">
                Sinyal Perlu Perhatian
              </h2>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {activeAnomalies.length > 0 ? `${activeAnomalies.length} sinyal` : "Normal"}
              </span>
            </div>

            {activeAnomalies.length === 0 ? (
              <div className="flex flex-1 items-center gap-2.5 rounded-xl border border-border/60 bg-background/40 px-3.5 py-4 text-[12.5px] text-muted-foreground">
                <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
                <span>Tidak ada lonjakan mendadak atau dugaan iklan mati saat ini.</span>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {activeAnomalies.map((anom) => {
                  const Icon = anom.icon;
                  const isActive = activeTab === anom.tab;
                  return (
                    <button
                      key={anom.tab}
                      type="button"
                      onClick={() => onSelectTab(anom.tab)}
                      aria-pressed={isActive}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                        isActive
                          ? "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)]/55"
                          : "border-border/70 bg-background/40 hover:bg-secondary/60"
                      }`}
                    >
                      <span
                        className={`flex size-7 shrink-0 items-center justify-center rounded-lg border ${anom.toneClass}`}
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium text-foreground">
                          {anom.label}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {anom.desc}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${anom.toneClass}`}
                      >
                        {fmt.format(anom.count)} SKU
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
