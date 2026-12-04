import type { GacorRopSignal, RopResult, RopStage, StockStatus } from "./types";

/**
 * ROP v4-D Hybrid — Lifecycle + Sinyal Gacor (Settled AP H-10..H-4) + Calendar WMA
 *
 * Hasil backtest 60 hari produksi (1.183 item PO, 324 SKU aktif):
 * - Pembagi smartAvg pakai hari kalender sejak firstSaleDate (bukan hanya hari ada sales).
 * - Jendela hari selesai (daysAgo 1..30) agar tidak off-by-one saat hari berjalan (daysAgo 0) sudah terisi.
 * - Lead time efektif berbasis median lead time terima PO aktual (fallback 3 hari bila master masih default 5).
 * - Mengintegrasikan 4 fase Gacor (TESTING, WINNING, WATCH_BONCOS, IKLAN_MATI) + jalur NON_ADS.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_LEGACY_LEAD_TIME = 5;
const DEFAULT_ACTUAL_LEAD_TIME = 3;
const VELOCITY_SPIKE_RATIO = 1.5;
const NEW_PRODUCT_GRACE_DAYS = 14;

const WINNING_BUFFER_DAYS = { rising: 5, stable: 4, falling: 1 } as const;
const NON_ADS_BUFFER_DAYS = { rising: 4, stable: 3, falling: 1 } as const;
const WINNING_SAFETY_LT_DAYS = 1;
const NON_ADS_SAFETY_LT_DAYS = 1;
const TESTING_TARGET_DAYS = 4;
const WATCH_BONCOS_TARGET_DAYS = 3;
const IKLAN_MATI_TAIL_TARGET_DAYS = 2;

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
  gacorSignal: GacorRopSignal | null;
}

export function resolveEffectiveLeadTimeDays(
  masterLeadTimeDays: number,
  actualLeadTimeDays: number | null,
): number {
  if (actualLeadTimeDays !== null && Number.isFinite(actualLeadTimeDays) && actualLeadTimeDays >= 0) {
    return Math.min(30, Math.max(2, Math.round(actualLeadTimeDays)));
  }
  if (!Number.isFinite(masterLeadTimeDays) || masterLeadTimeDays <= 0) {
    return DEFAULT_ACTUAL_LEAD_TIME;
  }
  if (masterLeadTimeDays === DEFAULT_LEGACY_LEAD_TIME) {
    return DEFAULT_ACTUAL_LEAD_TIME;
  }
  return Math.min(60, Math.max(1, Math.round(masterLeadTimeDays)));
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

  const effectiveLeadTimeDays = resolveEffectiveLeadTimeDays(
    input.leadTimeDays,
    input.actualLeadTimeDays,
  );
  const pendingOrderQty = Math.max(0, Math.round(input.pendingOrderQty ?? 0));
  const effectiveStock = input.totalStock + input.poActiveQty - pendingOrderQty;
  const pendingDeficit = pendingOrderQty > 0 ? Math.max(0, -effectiveStock) : 0;
  const hadRecentStockout = input.totalStock <= 0;
  const stage: RopStage = input.gacorSignal ? input.gacorSignal.stage : "NON_ADS";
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

  if (hasAnySales) {
    if (stage === "IKLAN_MATI") {
      if (hasRecentOrder) {
        const tailVel = smartAvg > 0 ? Math.min(avg3d, smartAvg) : avg3d;
        velocity = tailVel;
        rop = tailVel * 1;
        targetDays = IKLAN_MATI_TAIL_TARGET_DAYS;
        targetStock = tailVel * targetDays;
      } else {
        velocity = 0;
        rop = 0;
        targetDays = 0;
        targetStock = 0;
      }
    } else if (stage === "TESTING" || (stage === "NON_ADS" && ageDays < 10)) {
      if (hasRecentOrder) {
        const testingVel = Math.max(avg3d, smartAvg);
        velocity = testingVel;
        targetDays = TESTING_TARGET_DAYS;
        rop = testingVel * (TESTING_TARGET_DAYS - 1);
        targetStock = testingVel * targetDays;
      } else {
        velocity = 0;
        rop = 0;
        targetDays = 0;
        targetStock = 0;
      }
    } else if (stage === "WATCH_BONCOS") {
      if (hasRecentOrder) {
        targetDays = WATCH_BONCOS_TARGET_DAYS;
        rop = velocity * (WATCH_BONCOS_TARGET_DAYS - 1);
        targetStock = velocity * targetDays;
      } else {
        velocity = 0;
        rop = 0;
        targetDays = 0;
        targetStock = 0;
      }
    } else if (stage === "WINNING") {
      if (momentum === "rising" || (smartAvg > 0 && avg3d > smartAvg * 1.25)) {
        velocity = Math.max(smartAvg, avg3d);
      }
      const buffer = WINNING_BUFFER_DAYS[momentum];
      const triggerDays = effectiveLeadTimeDays + WINNING_SAFETY_LT_DAYS;
      targetDays = triggerDays + buffer;
      rop = velocity * triggerDays;
      targetStock = velocity * targetDays;
    } else {
      const buffer = NON_ADS_BUFFER_DAYS[momentum];
      const triggerDays = effectiveLeadTimeDays + NON_ADS_SAFETY_LT_DAYS;
      targetDays = triggerDays + buffer;
      rop = velocity * triggerDays;
      targetStock = velocity * targetDays;
    }
  }

  let orderQty: number;
  if (!input.reorderEnabled) {
    // Stop Restock: tidak nyetok buffer, tapi tetap beli pas menutup kekurangan order yang sudah masuk.
    orderQty = pendingDeficit > 0 ? Math.ceil(pendingDeficit) : 0;
  } else if (!hasAnySales || targetStock <= 0) {
    // Iklan mati / tanpa penjualan baru: tidak beli buffer, tapi tetap tutup defisit order yang sudah masuk.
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
  } else if (input.totalStock <= 0 && input.poActiveQty === 0) {
    status = "INACTIVE";
  } else if (input.totalStock <= 0 && input.poActiveQty > 0 && !hasAnySales) {
    status = "HEALTHY";
  } else if (!hasAnySales) {
    status = isNewProduct ? "HEALTHY" : "DEAD_STOCK";
  } else if (doi > 30 || (momentum === "falling" && doi > 20)) {
    status = "SLOW_MOVING";
  } else {
    status = "HEALTHY";
  }

  const adOffHint =
    input.reorderEnabled &&
    ((stage === "IKLAN_MATI" && input.totalStock > 0) ||
      (!hasRecentOrder && momentum === "falling" && input.totalStock > 0 && hasAnySales));

  const resumeHint = !input.reorderEnabled && hasRecentOrder;

  const velocitySpikeHint =
    input.reorderEnabled &&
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
    gacorSignal: input.gacorSignal,
    reorderEnabled: input.reorderEnabled,
    adOffHint,
    resumeHint,
    velocitySpikeHint,
  };
}
