export type HealthRangeDays = 14 | 30 | 60 | 90;

export interface HealthKpis {
  poStuckPct: number;
  poStuckValue: number;
  poMaturedValue: number;
  poStuckDelta: number | null;
  poOverridePct: number;
  poOverrideValue: number;
  poTotalValue: number;
  poOverrideCount: number;
  poTotalCount: number;
  poOverrideDelta: number | null;
  fillRateWinningPct: number;
  fillRateAllPct: number;
  estLostMargin: number;
  lostUnitsWinning: number;
  fillRateDelta: number | null;
  dioActiveDays: number;
  activeStockValue: number;
  dailyActiveCogs: number;
  dioDelta: number | null;
}

export interface DailyCapitalPoint {
  date: string;
  activeValue: number;
  slowValue: number;
  deadValue: number;
  fossilValue: number;
  totalValue: number;
  nonFossilTotal: number;
}

export interface DailyStockoutSku {
  productId: string;
  sku: string;
  name: string;
  lostUnits: number;
}

export interface DailyFillRatePoint {
  date: string;
  winningPct: number;
  allPct: number;
  fulfilledUnits: number;
  unfulfilledUnits: number;
  topStockoutSkus: DailyStockoutSku[];
}

export interface DailyPoQualityPoint {
  date: string;
  stuckPct: number | null;
  stuckValue: number;
  maturedValue: number;
  overridePct: number | null;
  overrideValue: number;
  totalPoValue: number;
}

export type AgingBucketKey = "0-14" | "15-30" | "31-60" | "61-90" | "gt90" | "never";

export interface AgingBucketRow {
  key: AgingBucketKey;
  label: string;
  hint: string;
  skuCount: number;
  units: number;
  value: number;
  pctValue: number;
}

export interface RtsToSlowDeadSummary {
  units: number;
  value: number;
  skuCount: number;
  windowDays: 30;
}

export interface MonthlyLiquidationRow {
  month: string;
  label: string;
  liquidatedUnits: number;
  hppCair: number;
  estNetCash: number;
  netDiff: number;
  recoveryPct: number;
  estimated: boolean;
}

export interface SupplierLeadRankingRow {
  supplierId: string;
  supplierName: string;
  poCount: number;
  medianDays: number;
  p75Days: number;
  pctLateOver4d: number;
  grade: "FAST" | "NORMAL" | "SLOW";
}

export interface TopStuckPoRow {
  poId: string;
  poNumber: string;
  receivedDate: string;
  supplierName: string;
  productId: string;
  sku: string;
  name: string;
  receivedQty: number;
  soldQty: number;
  sellThroughPct: number;
  stuckValue: number;
}

export interface RecentOverridePoRow {
  poId: string;
  poNumber: string;
  orderDate: string;
  status: string;
  supplierName: string;
  requester: string;
  reason: string;
  requestedQty: number | null;
  suggestedQty: number | null;
  totalValue: number;
  source: "TAGGED" | "ZERO_SALES_7D";
}

export interface InventoryHealthResponse {
  generatedAt: string;
  rangeDays: HealthRangeDays;
  warehouseId: string | null;
  warehouseName: string | null;
  warehouses: { id: string; name: string }[];
  kpis: HealthKpis;
  dailyCapital: DailyCapitalPoint[];
  dailyFillRate: DailyFillRatePoint[];
  dailyPoQuality: DailyPoQualityPoint[];
  agingBuckets: AgingBucketRow[];
  rtsToSlowDead: RtsToSlowDeadSummary;
  monthlyLiquidation: MonthlyLiquidationRow[];
  supplierRanking: SupplierLeadRankingRow[];
  topStuckPos: TopStuckPoRow[];
  recentOverrides: RecentOverridePoRow[];
}
