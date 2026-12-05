"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ChevronRight,
  Link2,
  ShieldCheck,
  ShoppingBag,
  type LucideIcon,
} from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import type { FeatureKey } from "@/lib/features";
import type { SidebarAlerts } from "@/lib/sidebar-alerts";

interface OperationalNoticeBarProps {
  features: FeatureKey[];
  alerts: SidebarAlerts;
  unmappedScalevCount: number;
  missingSalesDates?: string[];
  gacorDisconnected?: boolean;
  autoSyncFailed?: boolean;
}

interface NoticeItem {
  id: string;
  label: string;
  count: number;
  unit: string;
  href?: string;
  tip?: string;
  icon: LucideIcon;
  toneClass: string;
}

const fmt = new Intl.NumberFormat("id-ID");

export function OperationalNoticeBar({
  features,
  alerts,
  unmappedScalevCount,
  missingSalesDates = [],
  gacorDisconnected = false,
  autoSyncFailed = false,
}: OperationalNoticeBarProps) {
  const has = (f: FeatureKey) => features.includes(f);
  const mappingTotal = Math.max(alerts.mapping, unmappedScalevCount);

  const items: NoticeItem[] = [];
  if (has("approval") && alerts.pendingApprovals > 0) {
    items.push({
      id: "approval",
      label: "PO tunggu approval",
      count: alerts.pendingApprovals,
      unit: "PO",
      href: "/approval",
      icon: ShieldCheck,
      toneClass: "bg-warning-muted text-warning border-warning-border",
    });
  }
  if (has("pembelian") && alerts.siapDiorder > 0) {
    items.push({
      id: "siap-diorder",
      label: "PO siap diorder",
      count: alerts.siapDiorder,
      unit: "PO",
      href: "/pembelian?tab=sudah-beli",
      icon: ShoppingBag,
      toneClass: "bg-info-muted text-info border-info-border",
    });
  }
  if (has("inventory") && alerts.stokMinus > 0) {
    items.push({
      id: "stok-minus",
      label: "Stok minus",
      count: alerts.stokMinus,
      unit: "SKU",
      href: "/inventory",
      icon: AlertTriangle,
      toneClass: "bg-danger-muted text-danger border-danger-border",
    });
  }
  if (has("mapping") && mappingTotal > 0) {
    items.push({
      id: "mapping",
      label: "Belum mapping",
      count: mappingTotal,
      unit: "item",
      href: "/mapping",
      icon: Link2,
      toneClass: "bg-warning-muted text-warning border-warning-border",
    });
  }
  if (missingSalesDates.length > 0) {
    items.push({
      id: "sales-health",
      label: "Data harian bolong",
      count: missingSalesDates.length,
      unit: "hari",
      href: has("scalev-stores") ? "/settings/scalev-stores" : undefined,
      tip: has("scalev-stores")
        ? undefined
        : "Hubungi Admin untuk tarik ulang data penjualan yang kosong di Pengaturan → Toko Scalev.",
      icon: AlertTriangle,
      toneClass: "bg-warning-muted text-warning border-warning-border",
    });
  }
  if (gacorDisconnected) {
    items.push({
      id: "gacor-down",
      label: "Sinyal Gacor terputus",
      count: 1,
      unit: "koneksi",
      tip: "Tampilan sementara memakai mode Non-Ads hingga koneksi Gacor tersambung kembali.",
      icon: AlertTriangle,
      toneClass: "bg-warning-muted text-warning border-warning-border",
    });
  }
  if (autoSyncFailed) {
    items.push({
      id: "auto-sync-failed",
      label: "Cek otomatis iklan gagal",
      count: 1,
      unit: "sync",
      tip: "Sinkronisasi status iklan terakhir gagal — status iklan sebelumnya dipertahankan.",
      icon: AlertTriangle,
      toneClass: "bg-warning-muted text-warning border-warning-border",
    });
  }

  if (items.length === 0) return null;

  return (
    <div
      aria-label="Antrean operasional mendesak"
      className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 shadow-sm"
    >
      <span className="text-[12px] font-medium text-muted-foreground">
        Perlu ditindaklanjuti:
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {items.map((item) => {
          const Icon = item.icon;
          const chipClass = `inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${item.toneClass}`;
          const content = (
            <>
              <Icon className="size-3 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
              <span className="font-mono font-semibold tabular-nums">
                {fmt.format(item.count)} {item.unit}
              </span>
              {item.href && <ChevronRight className="size-3 opacity-70" aria-hidden="true" />}
            </>
          );

          if (item.href) {
            return (
              <Link
                key={item.id}
                href={item.href}
                className={`${chipClass} transition-opacity hover:opacity-85`}
              >
                {content}
              </Link>
            );
          }

          return (
            <InfoTip key={item.id} tip={item.tip ?? ""} className="cursor-help">
              <span className={chipClass}>{content}</span>
            </InfoTip>
          );
        })}
      </div>
    </div>
  );
}
