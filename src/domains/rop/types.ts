export type GacorRopStage = "TESTING" | "WINNING" | "WATCH_BONCOS" | "IKLAN_MATI";

export type RopStage = GacorRopStage | "NON_ADS";

export type RopPolicy =
  | "WINNING_SAFE"
  | "NON_ADS_EVERGREEN"
  | "CONSUMABLE"
  | "TESTING_TIGHT"
  | "PENDING_ONLY"
  | "STOP_RESTOCK";

export type StockStatus =
  | "REORDER"
  | "HEALTHY"
  | "SLOW_MOVING"
  | "DEAD_STOCK"
  | "INACTIVE";

export interface GacorRopSignal {
  parentSku: string;
  stage: GacorRopStage;
  settledAp7d: number | null;
  settledIncomplete: boolean;
  settledSpend7d: number;
  spendRecent3d: number;
  spendToday?: number;
  adAgeDays: number;
  firstSpendDate: string;
  hasManualSpend7d?: boolean;
}

export interface GacorSignalsResponse {
  available: boolean;
  asOfDate: string | null;
  totalSpendToday: number;
  adParentSkus: string[];
  signals: Record<string, GacorRopSignal>;
}

export interface AutoRestockSyncState {
  lastRunAt: string;
  asOfDate: string | null;
  trigger: "CRON" | "MANUAL";
  status: "SUCCEEDED" | "SKIPPED" | "FAILED";
  reason: string | null;
  checkedCount: number;
  stoppedCount: number;
  resumedCount: number;
  totalStoppedAdProducts: number;
  totalActiveAdProducts: number;
  totalSpendToday: number | null;
}

export interface RopResult {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  leadTimeDays: number;
  effectiveLeadTimeDays: number;
  smartAvg: number;
  avg3d: number;
  avg7d: number;
  avg14d: number;
  avg30d: number;
  velocity: number;
  rop: number;
  orderQty: number;
  poActiveQty: number;
  poPendingQty: number;
  pendingOrderQty: number;
  targetDays: number;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  status: StockStatus;
  isNewProduct: boolean;
  isOutOfStock: boolean;
  momentum: "rising" | "falling" | "stable";
  stage: RopStage;
  pendingOnly: boolean;
  ropPolicy: RopPolicy;
  gacorSignal: GacorRopSignal | null;
  isConsumable?: boolean;
  reorderEnabled: boolean;
  adOffHint: boolean;
  resumeHint: boolean;
  velocitySpikeHint: boolean;
}
