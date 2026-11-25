"use client";

import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronRight,
  Link2,
  ScanBarcode,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  Truck,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import { formatRp } from "@/lib/format";
import type { FeatureKey } from "@/lib/features";
import type { SidebarAlerts } from "@/lib/sidebar-alerts";

export type DashboardFilterTab =
  | "deadstock"
  | "alert"
  | "ok"
  | "slow"
  | "paused"
  | "spike"
  | "resume";

interface DashboardOverviewProps {
  activeTab: DashboardFilterTab;
  onSelectTab: (tab: DashboardFilterTab) => void;
  features: FeatureKey[];
  alerts: SidebarAlerts;
  unmappedScalevCount: number;
  alertCount: number;
  alertValue: number;
  alertNoHpp: number;
  deadstockCount: number;
  deadstockValue: number;
  deadstockNoHpp: number;
  slowMovingCount: number;
  slowValue: number;
  slowNoHpp: number;
  okCount: number;
  pausedCount: number;
  resumeHintCount: number;
  velocitySpikeCount: number;
}

interface ActionItem {
  id: string;
  label: string;
  sub: string;
  count: number;
  unit: string;
  icon: LucideIcon;
  tone: "danger" | "warning" | "info";
  href?: string;
  onClick?: () => void;
}

const fmt = new Intl.NumberFormat("id-ID");

const TONE_BOX: Record<ActionItem["tone"], string> = {
  danger: "bg-danger-muted text-danger",
  warning: "bg-warning-muted text-warning",
  info: "bg-info-muted text-info",
};

const TONE_PILL: Record<ActionItem["tone"], string> = {
  danger: "bg-danger-muted text-danger border-danger-border",
  warning: "bg-warning-muted text-warning border-warning-border",
  info: "bg-info-muted text-info border-info-border",
};

function pct(value: number, total: number): string {
  if (total <= 0) return "0%";
  const raw = (value / total) * 100;
  if (raw > 0 && raw < 1) return "<1%";
  return `${Math.round(raw)}%`;
}

export function DashboardOverview({
  activeTab,
  onSelectTab,
  features,
  alerts,
  unmappedScalevCount,
  alertCount,
  alertValue,
  alertNoHpp,
  deadstockCount,
  deadstockValue,
  deadstockNoHpp,
  slowMovingCount,
  slowValue,
  slowNoHpp,
  okCount,
  pausedCount,
  resumeHintCount,
  velocitySpikeCount,
}: DashboardOverviewProps) {
  const has = (f: FeatureKey) => features.includes(f);
  const totalMonitored = alertCount + slowMovingCount + deadstockCount + okCount + pausedCount;
  const mappingTotal = Math.max(alerts.mapping, unmappedScalevCount);

  const healthMetrics: {
    tab: DashboardFilterTab;
    label: string;
    count: number;
    dot: string;
    sub: string;
    noHpp?: number;
  }[] = [
    {
      tab: "alert",
      label: "Perlu Beli",
      count: alertCount,
      dot: "bg-danger-solid",
      sub: alertCount > 0 ? `Est. modal Rp ${formatRp(alertValue)}` : "Stok tercukupi",
      noHpp: alertNoHpp,
    },
    {
      tab: "deadstock",
      label: "Deadstock",
      count: deadstockCount,
      dot: "bg-neutral-solid",
      sub: deadstockCount > 0 ? `Est. Rp ${formatRp(deadstockValue)}` : "Tidak ada stok mengendap",
      noHpp: deadstockNoHpp,
    },
    {
      tab: "slow",
      label: "Lambat laku",
      count: slowMovingCount,
      dot: "bg-warning-solid",
      sub: slowMovingCount > 0 ? `Est. Rp ${formatRp(slowValue)}` : "Tidak ada overstock",
      noHpp: slowNoHpp,
    },
    {
      tab: "ok",
      label: "Aman",
      count: okCount,
      dot: "bg-[#0284C7]",
      sub: "Stok sehat · tidak perlu aksi",
    },
  ];

  const actions: ActionItem[] = [];
  if (has("approval") && alerts.pendingApprovals > 0) {
    actions.push({
      id: "approval",
      label: "PO menunggu approval",
      sub: "Tinjau dan setujui pengajuan pembelian",
      count: alerts.pendingApprovals,
      unit: "PO",
      icon: ShieldCheck,
      tone: "warning",
      href: "/approval",
    });
  }
  if (has("pembelian") && alerts.siapDiorder > 0) {
    actions.push({
      id: "siap-diorder",
      label: "PO siap diorder",
      sub: "Sudah disetujui, lanjut proses ke supplier",
      count: alerts.siapDiorder,
      unit: "PO",
      icon: ShoppingBag,
      tone: "info",
      href: "/pembelian",
    });
  }
  if (has("inventory") && alerts.stokMinus > 0) {
    actions.push({
      id: "stok-minus",
      label: "Produk stok minus",
      sub: "Perlu koreksi lewat Stock Opname atau upload stok",
      count: alerts.stokMinus,
      unit: "SKU",
      icon: AlertTriangle,
      tone: "danger",
      href: "/inventory",
    });
  }
  if (has("mapping") && mappingTotal > 0) {
    actions.push({
      id: "mapping",
      label: "Item belum termapping",
      sub: "Hubungkan SKU channel agar stok & penjualan akurat",
      count: mappingTotal,
      unit: "item",
      icon: Link2,
      tone: "warning",
      href: "/mapping",
    });
  }
  if (resumeHintCount > 0) {
    actions.push({
      id: "resume",
      label: "Dijeda tapi ada penjualan",
      sub: "Cek apakah iklan dinyalakan lagi",
      count: resumeHintCount,
      unit: "SKU",
      icon: Bell,
      tone: "info",
      onClick: () => onSelectTab("resume"),
    });
  }
  if (velocitySpikeCount > 0) {
    actions.push({
      id: "spike",
      label: "Lonjakan penjualan",
      sub: "Rata-rata 3 hari terakhir jauh di atas WMA",
      count: velocitySpikeCount,
      unit: "SKU",
      icon: TrendingUp,
      tone: "info",
      onClick: () => onSelectTab("spike"),
    });
  }
  if (has("pembelian") && alertCount > 0 && actions.length < 4) {
    actions.push({
      id: "buat-po",
      label: "Ajukan pembelian stok",
      sub: `Est. modal Rp ${formatRp(alertValue)}`,
      count: alertCount,
      unit: "SKU",
      icon: ShoppingCart,
      tone: "danger",
      href: "/pembelian",
    });
  }

  const allQuickLinks: { href: string; label: string; icon: LucideIcon; feature: FeatureKey }[] = [
    { href: "/pembelian", label: "Pembelian", icon: ShoppingBag, feature: "pembelian" },
    { href: "/packing-scan", label: "Packing", icon: ScanBarcode, feature: "packing-scan" },
    { href: "/input-mengantar", label: "Mengantar", icon: Truck, feature: "input-mengantar" },
    { href: "/sales", label: "Penjualan", icon: ShoppingCart, feature: "sales" },
    { href: "/inventory", label: "Stok Gudang", icon: Warehouse, feature: "inventory" },
  ];
  const quickLinks = allQuickLinks.filter((q) => has(q.feature));

  const segments = [
    { key: "alert", label: "Perlu Beli", value: alertCount, color: "bg-danger-solid" },
    { key: "slow", label: "Lambat laku", value: slowMovingCount, color: "bg-warning-solid" },
    { key: "deadstock", label: "Deadstock", value: deadstockCount, color: "bg-neutral-solid/55" },
    { key: "ok", label: "Aman", value: okCount, color: "bg-[#0284C7]" },
  ].filter((s) => s.value > 0);

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      {/* Kiri: Kesehatan Inventaris */}
      <Card className="lg:col-span-7 py-0 gap-0">
        <CardContent className="p-4 md:p-5 flex flex-col gap-3.5 h-full">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[14px] font-semibold text-foreground">Kesehatan Inventaris</h2>
              <InfoTip label="Penjelasan status inventaris">
                <div className="space-y-1 text-[11px]">
                  <p><strong>Perlu Beli:</strong> stok + PO aktif di bawah ROP (Order Qty &gt; 0).</p>
                  <p><strong>Deadstock:</strong> ada stok tetapi WMA = 0 (tanpa penjualan).</p>
                  <p><strong>Lambat laku:</strong> permintaan turun atau stok &gt; 30 hari.</p>
                  <p><strong>Aman:</strong> stok sehat, tidak perlu aksi.</p>
                </div>
              </InfoTip>
            </div>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {fmt.format(totalMonitored)} SKU aktif
            </span>
          </div>

          {/* Stacked proportion bar */}
          <div
            className="flex h-2 w-full overflow-hidden rounded-full bg-secondary gap-[2px]"
            aria-label="Distribusi kesehatan stok"
          >
            {segments.map((seg) => (
              <div
                key={seg.key}
                className={`${seg.color} h-full transition-[width]`}
                style={{ width: `${(seg.value / Math.max(totalMonitored, 1)) * 100}%` }}
                title={`${seg.label}: ${fmt.format(seg.value)} SKU (${pct(seg.value, totalMonitored)})`}
              />
            ))}
          </div>

          {/* 2x2 Interactive Metric Grid */}
          <div className="grid grid-cols-2 gap-2.5 flex-1">
            {healthMetrics.map((m) => {
              const isActive = activeTab === m.tab;
              return (
                <button
                  key={m.tab}
                  type="button"
                  onClick={() => onSelectTab(m.tab)}
                  aria-pressed={isActive}
                  className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isActive
                      ? "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)]/70"
                      : "border-border/70 bg-background/40 hover:border-border hover:bg-secondary/60"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className={`size-2 shrink-0 rounded-full ${m.dot}`} aria-hidden="true" />
                    <span className="text-xs font-medium text-muted-foreground truncate">{m.label}</span>
                    <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
                      {pct(m.count, totalMonitored)}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[22px] font-semibold leading-tight text-foreground tabular-nums">
                    {fmt.format(m.count)}
                  </p>
                  <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                    {m.sub}
                    {m.noHpp && m.noHpp > 0 ? (
                      <span className="text-warning"> · {m.noHpp} tanpa HPP</span>
                    ) : null}
                  </p>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Kanan: Pusat Navigasi & Tindak Lanjut */}
      <Card className="lg:col-span-5 py-0 gap-0 flex flex-col">
        <div className="flex items-center justify-between border-b border-border/60 px-4 py-3 md:px-5">
          <h2 className="text-[14px] font-semibold text-foreground">Perlu Ditindaklanjuti</h2>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {actions.length > 0 ? `${actions.length} item` : "Bersih"}
          </span>
        </div>

        <CardContent className="p-0 flex-1 flex flex-col justify-between">
          {actions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-5 py-8 text-center">
              <CheckCircle2 className="size-6 text-success" aria-hidden="true" />
              <p className="text-[13px] font-medium text-foreground">Semua antrean operasional bersih</p>
              <p className="text-xs text-muted-foreground">Tidak ada PO tertunda, stok minus, atau mapping yang mendesak.</p>
            </div>
          ) : (
            <div className="divide-y divide-border/60">
              {actions.slice(0, 4).map((item) => {
                const Icon = item.icon;
                const inner = (
                  <>
                    <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${TONE_BOX[item.tone]}`}>
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-foreground">{item.label}</p>
                      <p className="truncate text-[11.5px] text-muted-foreground">{item.sub}</p>
                    </div>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${TONE_PILL[item.tone]}`}>
                      {fmt.format(item.count)} {item.unit}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                  </>
                );
                const rowClass =
                  "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-secondary/60 md:px-5";
                return item.href ? (
                  <Link key={item.id} href={item.href} className={rowClass}>
                    {inner}
                  </Link>
                ) : (
                  <button key={item.id} type="button" onClick={item.onClick} className={rowClass}>
                    {inner}
                  </button>
                );
              })}
            </div>
          )}

          {quickLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 bg-background/40 px-4 py-2.5 md:px-5">
              <span className="mr-1 text-[11px] font-medium text-muted-foreground">Pintasan</span>
              {quickLinks.slice(0, 4).map((q) => {
                const Icon = q.icon;
                return (
                  <Link
                    key={q.href}
                    href={q.href}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground transition-colors hover:bg-secondary"
                  >
                    <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    {q.label}
                  </Link>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
