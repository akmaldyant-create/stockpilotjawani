import type { GacorRopSignal, RopPolicy, RopResult, RopStage, StockStatus } from "./types";

/**
 * ROP v4-D Hybrid (Fase 1 Pareto Small-Batch + Winning Aman)
 *
 * - Pembagi smartAvg pakai hari kalender sejak firstSaleDate (jendela selesai daysAgo 1..30).
 * - Lead time efektif dibulatkan ke atas (Math.ceil) dan memakai P75/P90 untuk produk cepat.
 * - WINNING: aman (LT P75/P90 + safety 1h + buffer 4h/3h/1h).
 * - TESTING: ketat (ROP 2 hari, Target 3 hari).
 * - NON_ADS Evergreen (>=30h & >=2 pcs/hr): LT_P75 + buffer tipis (3h/2h/1h).
 * - IKLAN_MATI, WATCH_BONCOS, & NON_ADS pelan (<2 pcs/hr atau <30h): Pending-Only (0 forecast).
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_LEGACY_LEAD_TIME = 5;
const DEFAULT_ACTUAL_LEAD_TIME = 3;
const VELOCITY_SPIKE_RATIO = 1.5;
const NEW_PRODUCT_GRACE_DAYS = 14;

const WINNING_BUFFER_DAYS = { rising: 4, stable: 3, falling: 1 } as const;
const NON_ADS_EVERGREEN_BUFFER_DAYS = { rising: 3, stable: 2, falling: 1 } as const;
const WINNING_SAFETY_LT_DAYS = 1;
const TESTING_ROP_DAYS = 2;
const TESTING_TARGET_DAYS = 3;
const EVERGREEN_MIN_AGE_DAYS = 30;
const EVERGREEN_MIN_DAILY_VELOCITY = 2;

export interface DailySaleInput {
  date: Date;
  quantity: number;
}

export interface ProductRopInput {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  leadTimeDays: number;
  actualLeadTimeDays: number | null;
  actualLeadTimeP75Days?: number | null;
  actualLeadTimeP90Days?: number | null;
  reorderEnabled: boolean;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  poActiveQty: number;
  poPendingQty: number;
  pendingOrderQty?: number;
  dailySales30d: DailySaleInput[];
  firstSaleDate: Date | null;
  createdAt?: Date | null;
  firstReceivedDate?: Date | null;
  isConsumable?: boolean;
  gacorSignal: GacorRopSignal | null;
}

export function computePercentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const clampedP = Math.min(1, Math.max(0, p));
  const pos = (sorted.length - 1) * clampedP;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function resolveEffectiveLeadTimeDays(
  masterLeadTimeDays: number,
  actualLeadTimeDays: number | null,
): number {
  if (actualLeadTimeDays !== null && Number.isFinite(actualLeadTimeDays) && actualLeadTimeDays >= 0) {
    return Math.min(30, Math.max(2, Math.ceil(actualLeadTimeDays)));
  }
  if (!Number.isFinite(masterLeadTimeDays) || masterLeadTimeDays <= 0) {
    return DEFAULT_ACTUAL_LEAD_TIME;
  }
  if (masterLeadTimeDays === DEFAULT_LEGACY_LEAD_TIME) {
    return DEFAULT_ACTUAL_LEAD_TIME;
  }
  return Math.min(60, Math.max(1, Math.ceil(masterLeadTimeDays)));
}

function startOfDayUtc(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function computeProductRopV4(input: ProductRopInput, todayWibMidnightUtc: Date): RopResult {
  const todayUtc = startOfDayUtc(todayWibMidnightUtc);

  let todaySales = 0;
  let total3d = 0;
  let total7d = 0;
  let total14d = 0;
  let total30d = 0;
  let weightedSum = 0;

  const activeDays14 = new Set<number>();
  const activeDays30 = new Set<number>();

  for (const sale of input.dailySales30d) {
    if (!Number.isFinite(sale.quantity) || sale.quantity <= 0) continue;
    const saleUtc = startOfDayUtc(sale.date);
    const daysAgo = Math.floor((todayUtc - saleUtc) / MS_PER_DAY);

    if (daysAgo === 0) {
      todaySales += sale.quantity;
      continue;
    }
    if (daysAgo < 1 || daysAgo > 30) continue;

    activeDays30.add(daysAgo);
    total30d += sale.quantity;

    if (daysAgo <= 14) {
      activeDays14.add(daysAgo);
      total14d += sale.quantity;
    }
    if (daysAgo <= 7) {
      total7d += sale.quantity;
    }
    if (daysAgo <= 3) {
      total3d += sale.quantity;
    }

    const weight = daysAgo <= 7 ? 3 : daysAgo <= 14 ? 2 : 1;
    weightedSum += sale.quantity * weight;
  }

  // Jika produk baru hari ini saja punya order (belum ada hari selesai 1..30), pakai todaySales untuk cold-start
  const hasCompletedSales = activeDays30.size > 0;
  const hasAnySales = hasCompletedSales || todaySales > 0;

  const avg3d = hasCompletedSales ? total3d / 3 : todaySales / 3;
  const avg7d = total7d / 7;
  const avg14d = total14d / 14;
  const avg30d = hasCompletedSales ? total30d / 30 : 0;

  // Umur jualan sejak firstSaleDate (minimal 3 hari, maksimal 30 hari) untuk pembagi kalender WMA.
  const ageDays = input.firstSaleDate
    ? Math.max(0, Math.floor((todayUtc - startOfDayUtc(input.firstSaleDate)) / MS_PER_DAY))
    : 0;

  const calAge = hasCompletedSales ? Math.min(Math.max(ageDays, 3), 30) : 0;
  const cal7 = Math.min(calAge, 7);
  const cal14 = Math.max(Math.min(calAge, 14) - 7, 0);
  const cal30 = Math.max(calAge - 14, 0);
  const weightedCalendarDays = cal7 * 3 + cal14 * 2 + cal30 * 1;
  const smartAvg = weightedCalendarDays > 0
    ? weightedSum / weightedCalendarDays
    : todaySales > 0
      ? todaySales / 3
      : 0;

  // Momentum: butuh minimal umur 10 hari & 4 hari aktif di 14d terakhir agar tidak rising palsu.
  let momentum: RopResult["momentum"] = "stable";
  if (avg14d > 0 && ageDays >= 10 && activeDays14.size >= 4) {
    const ratio = avg7d / avg14d;
    if (ratio > 1.25) momentum = "rising";
    else if (ratio < 0.75) momentum = "falling";
  }

  const isConsumable = Boolean(input.isConsumable);
  const rawStage: RopStage = isConsumable
    ? "NON_ADS"
    : (input.gacorSignal ? input.gacorSignal.stage : "NON_ADS");
  const hasTodayAdSpend = !isConsumable && rawStage !== "NON_ADS" && (input.gacorSignal?.spendToday ?? 0) > 0;
  const effectiveReorderEnabled = input.reorderEnabled || hasTodayAdSpend;
  let stage: RopStage = rawStage;
  if (!effectiveReorderEnabled && rawStage !== "NON_ADS") {
    // Selaraskan stage dengan hasil auto-sync harian: SKU iklan yang sedang stop langsung tampil IKLAN_MATI.
    stage = "IKLAN_MATI";
  } else if (effectiveReorderEnabled && rawStage === "IKLAN_MATI" && hasTodayAdSpend) {
    // Defensive guard bila payload sinyal masih mengirim IKLAN_MATI bersamaan dengan spendToday > 0.
    stage = "TESTING";
  }
  const isFastWinning = stage === "WINNING" && (smartAvg >= 10 || momentum === "rising");
  const isEvergreenNonAds =
    !isConsumable &&
    stage === "NON_ADS" &&
    ageDays >= EVERGREEN_MIN_AGE_DAYS &&
    smartAvg >= EVERGREEN_MIN_DAILY_VELOCITY;
  const chosenActualLt = isFastWinning
    ? (input.actualLeadTimeP90Days ?? input.actualLeadTimeP75Days ?? input.actualLeadTimeDays)
    : stage === "WINNING" || isEvergreenNonAds || isConsumable
      ? (input.actualLeadTimeP75Days ?? input.actualLeadTimeDays)
      : input.actualLeadTimeDays;
  const effectiveLeadTimeDays = resolveEffectiveLeadTimeDays(
    input.leadTimeDays,
    chosenActualLt,
  );
  const pendingOrderQty = Math.max(0, Math.round(input.pendingOrderQty ?? 0));
  // Gabungkan PO aktif + PO menunggu persetujuan agar tidak terjadi dobel PO.
  const committedPoQty = input.poActiveQty + input.poPendingQty;
  const effectiveStock = input.totalStock + committedPoQty - pendingOrderQty;
  const pendingDeficit = pendingOrderQty > 0 ? Math.max(0, -effectiveStock) : 0;
  const hadRecentStockout = input.totalStock <= 0;
  const hasRecentOrder = total3d > 0 || todaySales > 0;

  let velocity = smartAvg;
  if (momentum === "rising") {
    velocity = Math.max(smartAvg, (smartAvg + avg3d) / 2);
  } else if (momentum === "falling") {
    velocity = hadRecentStockout ? smartAvg : Math.min(smartAvg, avg3d);
  }

  let rop = 0;
  let targetStock = 0;
  let targetDays = 0;
  let pendingOnly = true;
  let ropPolicy: RopPolicy = effectiveReorderEnabled ? "PENDING_ONLY" : "STOP_RESTOCK";

  if (effectiveReorderEnabled && hasAnySales) {
    if (stage === "WINNING") {
      if (momentum === "rising" || (smartAvg > 0 && avg3d > smartAvg * 1.25)) {
        velocity = Math.max(smartAvg, avg3d);
      }
      const buffer = WINNING_BUFFER_DAYS[momentum];
      const triggerDays = effectiveLeadTimeDays + WINNING_SAFETY_LT_DAYS;
      targetDays = triggerDays + buffer;
      rop = velocity * triggerDays;
      targetStock = velocity * targetDays;
      pendingOnly = false;
      ropPolicy = "WINNING_SAFE";
    } else if (stage === "TESTING") {
      if (hasRecentOrder) {
        const testingVel = Math.max(avg3d, smartAvg);
        velocity = testingVel;
        targetDays = TESTING_TARGET_DAYS;
        rop = testingVel * TESTING_ROP_DAYS;
        targetStock = testingVel * targetDays;
        pendingOnly = false;
        ropPolicy = "TESTING_TIGHT";
      } else {
        velocity = 0;
      }
    } else if (isConsumable || isEvergreenNonAds) {
      const buffer = NON_ADS_EVERGREEN_BUFFER_DAYS[momentum];
      const triggerDays = effectiveLeadTimeDays;
      targetDays = triggerDays + buffer;
      rop = velocity * triggerDays;
      targetStock = velocity * targetDays;
      pendingOnly = false;
      ropPolicy = isConsumable ? "CONSUMABLE" : "NON_ADS_EVERGREEN";
    } else {
      // IKLAN_MATI, WATCH_BONCOS, dan NON_ADS pelan (<2 pcs/hari atau <30 hari): mode Pending-Only (0 forecast).
      velocity = 0;
    }
  } else if (!effectiveReorderEnabled) {
    pendingOnly = true;
    ropPolicy = "STOP_RESTOCK";
  }

  let orderQty: number;
  if (!effectiveReorderEnabled || pendingOnly || !hasAnySales || targetStock <= 0) {
    // Stop Restock / Pending-Only: tidak nyetok buffer, beli pas tutup defisit pending order saja.
    orderQty = pendingDeficit > 0 ? Math.ceil(pendingDeficit) : 0;
  } else if (effectiveStock > rop) {
    orderQty = 0;
  } else {
    orderQty = Math.ceil(Math.max(0, targetStock - effectiveStock));
  }

  const freeStock = Math.max(0, input.totalStock - pendingOrderQty);
  const doi = smartAvg > 0
    ? freeStock / smartAvg
    : freeStock > 0
      ? 999
      : 0;

  const graceAnchor = input.firstReceivedDate ?? input.createdAt ?? null;
  const daysSinceStockAnchor = graceAnchor
    ? Math.max(0, Math.floor((todayUtc - startOfDayUtc(graceAnchor)) / MS_PER_DAY))
    : null;
  const isNewProduct =
    !hasAnySales &&
    input.totalStock > 0 &&
    daysSinceStockAnchor !== null &&
    daysSinceStockAnchor <= NEW_PRODUCT_GRACE_DAYS;
  const isOutOfStock = input.totalStock <= 0;

  // Klasifikasi 5 status MECE (Mutually Exclusive, Collectively Exhaustive).
  // Kontrol manual `reorderEnabled` tidak menimpa status stok fisik.
  let status: StockStatus;
  if (orderQty > 0) {
    status = "REORDER";
  } else if (input.totalStock <= 0 && committedPoQty === 0) {
    status = "INACTIVE";
  } else if (input.totalStock <= 0 && committedPoQty > 0 && !hasAnySales) {
    status = "HEALTHY";
  } else if (!hasAnySales) {
    status = isNewProduct ? "HEALTHY" : "DEAD_STOCK";
  } else if (stage === "IKLAN_MATI" && input.totalStock > 0) {
    // Sisa stok produk Iklan Mati tidak boleh bersembunyi sebagai "Lancar" (HEALTHY).
    status = "SLOW_MOVING";
  } else if (doi > 30 || (momentum === "falling" && doi > 20)) {
    status = "SLOW_MOVING";
  } else {
    status = "HEALTHY";
  }

  const adOffHint =
    effectiveReorderEnabled &&
    stage !== "IKLAN_MATI" &&
    !hasRecentOrder &&
    momentum === "falling" &&
    input.totalStock > 0 &&
    hasAnySales;

  const resumeHint = stage === "IKLAN_MATI" && hasRecentOrder;

  const velocitySpikeHint =
    effectiveReorderEnabled &&
    stage !== "IKLAN_MATI" &&
    smartAvg > 0 &&
    avg3d > smartAvg * VELOCITY_SPIKE_RATIO &&
    ageDays >= 7;

  return {
    productId: input.productId,
    sku: input.sku,
    name: input.name,
    category: input.category,
    unit: input.unit,
    leadTimeDays: input.leadTimeDays,
    effectiveLeadTimeDays,
    smartAvg,
    avg3d,
    avg7d,
    avg14d,
    avg30d,
    velocity,
    rop,
    orderQty,
    poActiveQty: input.poActiveQty,
    poPendingQty: input.poPendingQty,
    pendingOrderQty,
    targetDays,
    totalStock: input.totalStock,
    stockByWarehouse: input.stockByWarehouse,
    status,
    isNewProduct,
    isOutOfStock,
    momentum,
    stage,
    pendingOnly,
    ropPolicy,
    gacorSignal: isConsumable ? null : input.gacorSignal,
    isConsumable,
    reorderEnabled: effectiveReorderEnabled,
    adOffHint,
    resumeHint,
    velocitySpikeHint,
  };
}
