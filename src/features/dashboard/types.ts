import type {
  AutoRestockSyncState,
  GacorRopSignal,
  RopPolicy,
  RopResult,
  RopStage,
  StockStatus,
} from "@/domains/rop/types";
import type {
  DashboardFilterTab,
  DashboardSortKey,
  RestockFilter,
  SortDir,
  StageFilter,
} from "@/domains/rop/dashboard-metrics";

export type {
  AutoRestockSyncState,
  GacorRopSignal,
  RopPolicy,
  RopResult,
  RopStage,
  StockStatus,
  DashboardFilterTab,
  DashboardSortKey,
  RestockFilter,
  SortDir,
  StageFilter,
};

export interface DashboardRopMeta {
  engine: string;
  gacorConnected: boolean;
  gacorAsOfDate: string | null;
  generatedAt?: string;
  missingSalesDates?: string[];
  autoRestockSync?: AutoRestockSyncState | null;
}

export const STATUS_BADGE_META: Record<
  StockStatus,
  { label: string; className: string; dotClass: string }
> = {
  REORDER: {
    label: "Perlu beli",
    className: "bg-danger-muted text-danger border-danger-border",
    dotClass: "bg-danger-solid",
  },
  HEALTHY: {
    label: "Lancar",
    className: "bg-success-muted text-success border-success-border",
    dotClass: "bg-success-solid",
  },
  SLOW_MOVING: {
    label: "Lambat laku",
    className: "bg-warning-muted text-warning border-warning-border",
    dotClass: "bg-warning-solid",
  },
  DEAD_STOCK: {
    label: "Dead stock",
    className: "bg-neutral-muted text-neutral border-neutral-border",
    dotClass: "bg-neutral-solid",
  },
  INACTIVE: {
    label: "Tidak aktif",
    className: "bg-secondary text-muted-foreground border-border",
    dotClass: "bg-muted-foreground/50",
  },
};

export const STAGE_BADGE_META: Record<
  RopStage,
  { label: string; variant: "success" | "info" | "warning" | "danger" | "neutral" }
> = {
  WINNING: { label: "Winning", variant: "success" },
  TESTING: { label: "Testing", variant: "info" },
  WATCH_BONCOS: { label: "Watch Boncos", variant: "warning" },
  IKLAN_MATI: { label: "Iklan Mati", variant: "danger" },
  NON_ADS: { label: "Non-Ads", variant: "neutral" },
};

const WH_CODE: Record<string, string> = {
  Kediri: "KDR",
  Bogor: "BGR",
  Depok: "DPK",
};

const formatNum = new Intl.NumberFormat("id-ID");

export function whBreakdown(
  stockByWarehouse: { warehouseName: string; quantity: number }[],
): string {
  const parts = stockByWarehouse
    .filter((w) => w.quantity !== 0)
    .map(
      (w) =>
        `${WH_CODE[w.warehouseName] ?? w.warehouseName.slice(0, 3).toUpperCase()} ${formatNum.format(w.quantity)}`,
    );
  return parts.length > 0 ? parts.join(" · ") : "Stok 0";
}
