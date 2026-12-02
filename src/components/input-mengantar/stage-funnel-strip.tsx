"use client";

import { Fragment } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { TAB_META, type Bucket } from "./types";

const fmt = new Intl.NumberFormat("id-ID");

/**
 * Strip kartu tahap ringkas (Antrian Order 4-tahap funnel & Riwayat 3-tahap).
 * Mengikuti Bosbot/Stokin Design System: lebar proporsional (tidak melar kosong),
 * angka JetBrains Mono tabular, dan kartu aktif memakai aksen Stokin Sky Blue lembut.
 */
export function StageFunnelStrip({
  stages,
  activeStage,
  counts,
  onSelect,
  showArrows = false,
}: {
  stages: Bucket[];
  activeStage: Bucket;
  counts?: Partial<Record<Bucket, number>>;
  onSelect: (stage: Bucket) => void;
  showArrows?: boolean;
}) {
  const containerClass = showArrows
    ? "grid grid-cols-2 gap-2 sm:flex sm:w-full sm:max-w-[920px] sm:items-stretch sm:gap-1.5"
    : "grid w-full max-w-[680px] grid-cols-1 gap-2.5 sm:grid-cols-3";

  return (
    <div className={containerClass}>
      {stages.map((key, index) => {
        const meta = TAB_META[key];
        const Icon = meta.icon;
        const active = activeStage === key;
        const count = counts?.[key] ?? 0;

        return (
          <Fragment key={key}>
            <button
              type="button"
              onClick={() => onSelect(key)}
              aria-pressed={active}
              aria-label={`${meta.label}, ${count} order`}
              className={`flex min-w-0 flex-1 flex-col justify-between rounded-2xl border px-3.5 py-2.5 text-left shadow-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active
                  ? "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)]/60"
                  : "border-border bg-card hover:bg-secondary/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                  <span className={`size-2 shrink-0 rounded-full ${meta.dotTone}`} aria-hidden="true" />
                  <span className="truncate">{meta.label}</span>
                </span>
                <Icon className={`size-3.5 shrink-0 ${meta.tone} opacity-75`} aria-hidden="true" />
              </div>
              <p className="mt-1.5 font-mono text-[20px] leading-none font-semibold tracking-tight text-foreground tabular-nums">
                {fmt.format(count)}
                <span className="ml-1.5 font-sans text-[11.5px] font-medium text-muted-foreground">
                  order
                </span>
              </p>
            </button>
            {showArrows && index < stages.length - 1 && (
              <div className="hidden items-center justify-center text-muted-foreground/45 sm:flex" aria-hidden="true">
                <ChevronRight className="size-4 shrink-0" />
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

export interface SummaryKpiItem {
  key: string;
  label: string;
  value: number;
  unit: string;
  dotTone: string;
  icon: LucideIcon;
  iconTone: string;
}

/**
 * Strip KPI ringkas non-interaktif untuk sub-halaman Mapping Handler.
 */
export function SummaryKpiStrip({ items }: { items: SummaryKpiItem[] }) {
  return (
    <div className="grid w-full max-w-[920px] grid-cols-2 gap-2.5 sm:grid-cols-4">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.key}
            className="flex min-w-0 flex-col justify-between rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                <span className={`size-2 shrink-0 rounded-full ${item.dotTone}`} aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              <Icon className={`size-3.5 shrink-0 ${item.iconTone} opacity-75`} aria-hidden="true" />
            </div>
            <p className="mt-1.5 font-mono text-[20px] leading-none font-semibold tracking-tight text-foreground tabular-nums">
              {fmt.format(item.value)}
              <span className="ml-1.5 font-sans text-[11.5px] font-medium text-muted-foreground">
                {item.unit}
              </span>
            </p>
          </div>
        );
      })}
    </div>
  );
}
