"use client";

import Link from "next/link";
import { Bell, Lightbulb, ShoppingBag, TrendingUp } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { DashboardSummary } from "@/domains/rop/dashboard-metrics";
import type { DashboardFilterTab, RestockFilter, StageFilter } from "./types";

interface DashboardToolbarProps {
  summary: DashboardSummary;
  filterTab: DashboardFilterTab;
  stageFilter: StageFilter;
  restockFilter: RestockFilter;
  search: string;
  canBuildPo: boolean;
  selectedIds: Set<string>;
  onSelectTab: (tab: DashboardFilterTab) => void;
  onStageChange: (stage: StageFilter) => void;
  onRestockFilterChange: (next: RestockFilter) => void;
  onSearchChange: (value: string) => void;
}

const fmt = new Intl.NumberFormat("id-ID");

const STAGE_OPTIONS: { value: StageFilter; label: string }[] = [
  { value: "ALL", label: "Semua Stage" },
  { value: "WINNING", label: "Winning" },
  { value: "TESTING", label: "Testing" },
  { value: "WATCH_BONCOS", label: "Watch Boncos" },
  { value: "IKLAN_MATI", label: "Iklan Mati" },
  { value: "NON_ADS", label: "Non-Ads" },
];

const STAGE_LABELS: Record<StageFilter, string> = {
  ALL: "Semua Stage",
  WINNING: "Winning",
  TESTING: "Testing",
  WATCH_BONCOS: "Watch Boncos",
  IKLAN_MATI: "Iklan Mati",
  NON_ADS: "Non-Ads",
};

export function DashboardToolbar({
  summary,
  filterTab,
  stageFilter,
  restockFilter,
  search,
  canBuildPo,
  selectedIds,
  onSelectTab,
  onStageChange,
  onRestockFilterChange,
  onSearchChange,
}: DashboardToolbarProps) {
  const selectedArray = Array.from(selectedIds);
  const poDeepLink =
    selectedArray.length > 0
      ? `/pembelian?tab=perlu-beli&select=${encodeURIComponent(selectedArray.join(","))}`
      : "/pembelian?tab=perlu-beli";

  const showStopRestockToggle = summary.stoppedRestockCount > 0 || restockFilter === "STOPPED";
  const isStoppedOnly = restockFilter === "STOPPED";

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
      <div className="flex min-w-0 max-w-full flex-wrap gap-0.5 rounded-[10px] bg-secondary p-[3px]">
        {([
          ["alert", "Perlu Beli", summary.alertCount],
          ["healthy", "Lancar", summary.healthyCount],
          ["slow", "Lambat Laku", summary.slowMovingCount],
          ["deadstock", "Dead Stock", summary.deadstockCount],
          ["inactive", "Tidak Aktif", summary.inactiveCount],
        ] as [DashboardFilterTab, string, number][]).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filterTab === key}
            onClick={() => onSelectTab(key)}
            className={`shrink-0 rounded-lg border px-2.5 py-[5px] text-[11.5px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              filterTab === key
                ? "border-foreground bg-card font-semibold text-foreground shadow-sm"
                : "border-transparent font-medium text-muted-foreground hover:text-foreground"
            }`}
          >
            {label} ({fmt.format(count)})
          </button>
        ))}
      </div>

      {filterTab === "spike" && (
        <button
          type="button"
          onClick={() => onSelectTab("alert")}
          className="inline-flex items-center gap-1 rounded-lg border border-orange-border bg-orange-muted px-2.5 py-[5px] text-[11.5px] font-semibold text-orange"
        >
          <TrendingUp className="size-3" /> Lonjakan ({fmt.format(summary.velocitySpikeCount)}) ×
        </button>
      )}
      {filterTab === "adoff" && (
        <button
          type="button"
          onClick={() => onSelectTab("slow")}
          className="inline-flex items-center gap-1 rounded-lg border border-warning-border bg-warning-muted px-2.5 py-[5px] text-[11.5px] font-semibold text-warning"
        >
          <Lightbulb className="size-3" /> Diduga iklan mati ({fmt.format(summary.adOffCount)}) ×
        </button>
      )}
      {filterTab === "resume" && (
        <button
          type="button"
          onClick={() => onSelectTab("alert")}
          className="inline-flex items-center gap-1 rounded-lg border border-info-border bg-info-muted px-2.5 py-[5px] text-[11.5px] font-semibold text-info"
        >
          <Bell className="size-3" /> Stop restock + laku ({fmt.format(summary.resumeHintCount)}) ×
        </button>
      )}

      <Select
        value={stageFilter}
        onValueChange={(value) => {
          if (value) onStageChange(value as StageFilter);
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label="Filter stage iklan"
          className="min-w-[144px] text-[12.5px] font-medium text-foreground"
        >
          <SelectValue>{() => STAGE_LABELS[stageFilter]}</SelectValue>
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          {STAGE_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value} className="text-[12.5px]">
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {showStopRestockToggle && (
        <button
          type="button"
          aria-pressed={isStoppedOnly}
          onClick={() => onRestockFilterChange(isStoppedOnly ? "ALL" : "STOPPED")}
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            isStoppedOnly
              ? "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)] text-[var(--bos-accent)]"
              : "border-border bg-card text-muted-foreground hover:text-foreground"
          }`}
        >
          Stop Restock ({fmt.format(summary.stoppedRestockCount)})
        </button>
      )}

      <SearchInput
        containerClassName="flex-1 min-w-[160px] max-w-xs"
        aria-label="Cari SKU atau nama produk"
        placeholder="Cari SKU atau nama"
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        onClear={() => onSearchChange("")}
      />

      {canBuildPo && filterTab === "alert" && selectedArray.length > 0 && (
        <Link
          href={poDeepLink}
          className={cn(
            buttonVariants({ size: "sm", className: "ml-auto h-8 px-3.5 text-[12.5px] font-semibold" }),
          )}
        >
          <ShoppingBag className="mr-1.5 size-3.5" />
          Buat PO ({selectedArray.length} SKU)
        </Link>
      )}
    </div>
  );
}
