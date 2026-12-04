import type { RopResult, RopStage, StockStatus } from "./types";

export type DashboardFilterTab =
  | "alert"
  | "healthy"
  | "slow"
  | "deadstock"
  | "inactive"
  | "spike"
  | "adoff"
  | "resume";

export type StageFilter = "ALL" | RopStage;
export type RestockFilter = "ALL" | "STOPPED";

export type DashboardSortKey =
  | "sku"
  | "name"
  | "totalStock"
  | "smartAvg"
  | "doi"
  | "orderQty"
  | "stockValue"
  | "orderValue"
  | "status";

export type SortDir = "asc" | "desc";

export interface CompositionSegment {
  key: "healthy" | "slow" | "deadstock";
  label: string;
  value: number;
  units: number;
  count: number;
  pctByValue: number;
  pctByUnits: number;
}

export interface DashboardSummary {
  totalMonitored: number;
  totalUnits: number;
  totalStockValue: number;
  totalNoHpp: number;
  alertCount: number;
  outOfStockCount: number;
  alertValue: number;
  alertNoHpp: number;
  healthyCount: number;
  newProductCount: number;
  activeStockValue: number;
  activeStockUnits: number;
  slowMovingCount: number;
  slowValue: number;
  slowUnits: number;
  slowNoHpp: number;
  deadstockCount: number;
  deadstockValue: number;
  deadstockUnits: number;
  deadstockNoHpp: number;
  inactiveCount: number;
  stoppedRestockCount: number;
  velocitySpikeCount: number;
  adOffCount: number;
  resumeHintCount: number;
  composition: CompositionSegment[];
}

export const STATUS_SORT_ORDER: Record<StockStatus, number> = {
  REORDER: 0,
  SLOW_MOVING: 1,
  DEAD_STOCK: 2,
  HEALTHY: 3,
  INACTIVE: 4,
};

export function computeDoi(
  item: Pick<RopResult, "totalStock" | "smartAvg"> & { pendingOrderQty?: number },
): number {
  const freeStock = Math.max(0, item.totalStock - Math.max(0, item.pendingOrderQty ?? 0));
  if (item.smartAvg > 0) return Math.round(freeStock / item.smartAvg);
  return freeStock > 0 ? 999 : 0;
}

export function getItemHpp(productId: string, hppMap: Record<string, number>): number {
  const raw = hppMap[productId];
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

function toPercent(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

export function computeDashboardSummary(
  items: RopResult[],
  hppMap: Record<string, number>,
): DashboardSummary {
  let totalUnits = 0;
  let totalStockValue = 0;
  let totalNoHpp = 0;

  let alertCount = 0;
  let outOfStockCount = 0;
  let alertValue = 0;
  let alertNoHpp = 0;

  let healthyCount = 0;
  let newProductCount = 0;
  let activeStockValue = 0;
  let activeStockUnits = 0;

  let slowMovingCount = 0;
  let slowValue = 0;
  let slowUnits = 0;
  let slowNoHpp = 0;

  let deadstockCount = 0;
  let deadstockValue = 0;
  let deadstockUnits = 0;
  let deadstockNoHpp = 0;

  let inactiveCount = 0;
  let stoppedRestockCount = 0;
  let velocitySpikeCount = 0;
  let adOffCount = 0;
  let resumeHintCount = 0;

  for (const item of items) {
    const hpp = getItemHpp(item.productId, hppMap);
    const stockVal = item.totalStock * hpp;

    totalUnits += item.totalStock;
    totalStockValue += stockVal;
    if (item.totalStock > 0 && hpp === 0) totalNoHpp += 1;

    switch (item.status) {
      case "REORDER":
        alertCount += 1;
        if (item.isOutOfStock) outOfStockCount += 1;
        alertValue += item.orderQty * hpp;
        if (hpp === 0) alertNoHpp += 1;
        activeStockUnits += item.totalStock;
        activeStockValue += stockVal;
        break;
      case "HEALTHY":
        healthyCount += 1;
        if (item.isNewProduct) newProductCount += 1;
        activeStockUnits += item.totalStock;
        activeStockValue += stockVal;
        break;
      case "SLOW_MOVING":
        slowMovingCount += 1;
        slowUnits += item.totalStock;
        slowValue += stockVal;
        if (hpp === 0 && item.totalStock > 0) slowNoHpp += 1;
        break;
      case "DEAD_STOCK":
        deadstockCount += 1;
        deadstockUnits += item.totalStock;
        deadstockValue += stockVal;
        if (hpp === 0 && item.totalStock > 0) deadstockNoHpp += 1;
        break;
      case "INACTIVE":
        inactiveCount += 1;
        break;
    }

    if (!item.reorderEnabled) stoppedRestockCount += 1;
    if (item.velocitySpikeHint) velocitySpikeCount += 1;
    if (item.adOffHint) adOffCount += 1;
    if (item.resumeHint) resumeHintCount += 1;
  }

  const composition: CompositionSegment[] = [
    {
      key: "healthy",
      label: "Stok lancar & aktif",
      value: activeStockValue,
      units: activeStockUnits,
      count: healthyCount + alertCount,
      pctByValue: toPercent(activeStockValue, totalStockValue),
      pctByUnits: toPercent(activeStockUnits, totalUnits),
    },
    {
      key: "slow",
      label: "Lambat laku",
      value: slowValue,
      units: slowUnits,
      count: slowMovingCount,
      pctByValue: toPercent(slowValue, totalStockValue),
      pctByUnits: toPercent(slowUnits, totalUnits),
    },
    {
      key: "deadstock",
      label: "Dead stock",
      value: deadstockValue,
      units: deadstockUnits,
      count: deadstockCount,
      pctByValue: toPercent(deadstockValue, totalStockValue),
      pctByUnits: toPercent(deadstockUnits, totalUnits),
    },
  ];

  return {
    totalMonitored: items.length,
    totalUnits,
    totalStockValue,
    totalNoHpp,
    alertCount,
    outOfStockCount,
    alertValue,
    alertNoHpp,
    healthyCount,
    newProductCount,
    activeStockValue,
    activeStockUnits,
    slowMovingCount,
    slowValue,
    slowUnits,
    slowNoHpp,
    deadstockCount,
    deadstockValue,
    deadstockUnits,
    deadstockNoHpp,
    inactiveCount,
    stoppedRestockCount,
    velocitySpikeCount,
    adOffCount,
    resumeHintCount,
    composition,
  };
}

export function matchesDashboardTab(item: RopResult, tab: DashboardFilterTab): boolean {
  switch (tab) {
    case "alert":
      return item.status === "REORDER";
    case "healthy":
      return item.status === "HEALTHY";
    case "slow":
      return item.status === "SLOW_MOVING";
    case "deadstock":
      return item.status === "DEAD_STOCK";
    case "inactive":
      return item.status === "INACTIVE";
    case "spike":
      return item.velocitySpikeHint;
    case "adoff":
      return item.adOffHint;
    case "resume":
      return item.resumeHint;
  }
}

export function filterAndSortDashboardItems(
  items: RopResult[],
  hppMap: Record<string, number>,
  options: {
    tab: DashboardFilterTab;
    stage: StageFilter;
    restockFilter?: RestockFilter;
    search: string;
    sortKey: DashboardSortKey;
    sortDir: SortDir;
  },
): RopResult[] {
  const { tab, stage, restockFilter = "ALL", search, sortKey, sortDir } = options;
  const q = search.trim().toLowerCase();

  const filtered = items.filter((item) => {
    if (!matchesDashboardTab(item, tab)) return false;
    if (stage !== "ALL" && item.stage !== stage) return false;
    if (restockFilter === "STOPPED" && item.reorderEnabled) return false;
    if (q) {
      const hitSku = item.sku.toLowerCase().includes(q);
      const hitName = item.name.toLowerCase().includes(q);
      if (!hitSku && !hitName) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    let cmp = 0;
    switch (sortKey) {
      case "sku":
        cmp = a.sku.localeCompare(b.sku);
        break;
      case "name":
        cmp = a.name.localeCompare(b.name);
        break;
      case "totalStock":
        cmp = a.totalStock - b.totalStock;
        break;
      case "smartAvg":
        cmp = a.smartAvg - b.smartAvg;
        break;
      case "doi":
        cmp = computeDoi(a) - computeDoi(b);
        break;
      case "orderQty":
        cmp = a.orderQty - b.orderQty;
        break;
      case "stockValue":
        cmp =
          a.totalStock * getItemHpp(a.productId, hppMap) -
          b.totalStock * getItemHpp(b.productId, hppMap);
        break;
      case "orderValue":
        cmp =
          a.orderQty * getItemHpp(a.productId, hppMap) -
          b.orderQty * getItemHpp(b.productId, hppMap);
        break;
      case "status":
        cmp = (STATUS_SORT_ORDER[a.status] ?? 9) - (STATUS_SORT_ORDER[b.status] ?? 9);
        break;
    }
    if (cmp === 0) cmp = a.sku.localeCompare(b.sku);
    return sortDir === "asc" ? cmp : -cmp;
  });

  return sorted;
}
