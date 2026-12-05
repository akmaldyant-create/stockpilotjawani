import {
  computeAgingBuckets,
  computeMonthlyLiquidation,
} from "./health-aging-liquidation";
import {
  buildSalesQtyLookup,
  computePoQualityMetrics,
  computeSupplierLeadRanking,
  formatIsoDateUtc,
  type HealthPoRecord,
} from "./health-po-metrics";
import type {
  DailyCapitalPoint,
  DailyFillRatePoint,
  DailyStockoutSku,
  HealthRangeDays,
  InventoryHealthResponse,
  RtsToSlowDeadSummary,
} from "./types";

const MS_PER_DAY = 86_400_000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const EST_MARGIN_RATE = 0.35;

export interface HealthProductInput {
  id: string;
  sku: string;
  name: string;
  hpp: number;
  smartAvg: number;
  isWinningOrFast: boolean;
  currentStatus: string;
  currentStock: number;
}

export interface HealthMutationInput {
  productId: string;
  dayMs: number;
  inQty: number;
  outQty: number;
}

export interface HealthSaleInput {
  productId: string;
  dayMs: number;
  quantity: number;
}

export interface ComputeInventoryHealthInput {
  todayDayMs: number;
  rangeDays: HealthRangeDays;
  warehouseId: string | null;
  warehouseName: string | null;
  warehouses: { id: string; name: string }[];
  products: readonly HealthProductInput[];
  mutations: readonly HealthMutationInput[];
  salesRows: readonly HealthSaleInput[];
  lastSaleDayByProduct: ReadonlyMap<string, number>;
  returns30d: readonly { productId: string; quantity: number }[];
  codUnitPriceByProduct: ReadonlyMap<string, number>;
  pos: readonly HealthPoRecord[];
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function computeInventoryHealth(input: ComputeInventoryHealthInput): InventoryHealthResponse {
  const { todayDayMs, rangeDays, products, mutations, salesRows, lastSaleDayByProduct, returns30d, codUnitPriceByProduct, pos } = input;
  const daySeriesMs: number[] = [];
  for (let i = rangeDays - 1; i >= 0; i -= 1) {
    daySeriesMs.push(todayDayMs - i * MS_PER_DAY);
  }

  // Indeks mutasi per produk per hari untuk rekonstruksi stok mundur dari hari ini
  const mutByProdDay = new Map<string, Map<number, { inQty: number; outQty: number }>>();
  for (const m of mutations) {
    let map = mutByProdDay.get(m.productId);
    if (!map) {
      map = new Map();
      mutByProdDay.set(m.productId, map);
    }
    const prev = map.get(m.dayMs) ?? { inQty: 0, outQty: 0 };
    prev.inQty += m.inQty;
    prev.outQty += m.outQty;
    map.set(m.dayMs, prev);
  }

  // Indeks penjualan per produk per hari
  const salesByProdDay = new Map<string, Map<number, number>>();
  for (const s of salesRows) {
    if (!Number.isFinite(s.quantity) || s.quantity <= 0) continue;
    let map = salesByProdDay.get(s.productId);
    if (!map) {
      map = new Map();
      salesByProdDay.set(s.productId, map);
    }
    map.set(s.dayMs, (map.get(s.dayMs) ?? 0) + s.quantity);
  }

  // Rekonstruksi stok akhir hari untuk setiap tanggal di daySeriesMs
  const stockByProdDay = new Map<string, number[]>();
  for (const p of products) {
    const arr = new Array<number>(daySeriesMs.length);
    const mMap = mutByProdDay.get(p.id);
    let running = p.currentStock;
    for (let idx = daySeriesMs.length - 1; idx >= 0; idx -= 1) {
      const dayMs = daySeriesMs[idx];
      arr[idx] = Math.max(0, running);
      const mut = mMap?.get(dayMs);
      if (mut) {
        running = running - mut.inQty + mut.outQty;
      }
    }
    stockByProdDay.set(p.id, arr);
  }

  // Precompute prefix sales 120 hari sebelum daySeriesMs[0] hingga todayDayMs untuk O(1) lookup rolling 30d
  const dailyCapital: DailyCapitalPoint[] = [];
  const dailyFillRate: DailyFillRatePoint[] = [];
  const dioSeries: number[] = [];
  let totalLostWinningUnits = 0;
  let totalEstLostMargin = 0;
  let totalWinFulfilled = 0;
  let totalWinDemand = 0;
  let totalAllFulfilled = 0;
  let totalAllDemand = 0;

  for (let idx = 0; idx < daySeriesMs.length; idx += 1) {
    const dayMs = daySeriesMs[idx];
    const window30Start = dayMs - 29 * MS_PER_DAY;
    const window90Start = dayMs - 90 * MS_PER_DAY;

    let activeValue = 0;
    let slowValue = 0;
    let deadValue = 0;
    let fossilValue = 0;
    let activeCogsOnDay = 0;

    let dayWinFulfilled = 0;
    let dayWinDemand = 0;
    let dayAllFulfilled = 0;
    let dayAllDemand = 0;
    const stockoutSkus: DailyStockoutSku[] = [];

    for (const p of products) {
      const stock = stockByProdDay.get(p.id)?.[idx] ?? 0;
      const sMap = salesByProdDay.get(p.id);

      let sales30d = 0;
      let sales90d = 0;
      let salesToday = 0;
      if (sMap) {
        for (const [sDay, qty] of sMap.entries()) {
          if (sDay > dayMs) continue;
          if (sDay === dayMs) salesToday += qty;
          if (sDay >= window30Start) sales30d += qty;
          if (sDay >= window90Start) sales90d += qty;
        }
      }

      const avg30 = sales30d / 30;
      if (stock > 0 && p.hpp > 0) {
        const val = stock * p.hpp;
        if (sales30d === 0) {
          deadValue += val;
          const lastEver = lastSaleDayByProduct.get(p.id) ?? null;
          if (sales90d === 0 && (lastEver === null || lastEver < window90Start)) {
            fossilValue += val;
          }
        } else if (stock / avg30 > 30) {
          slowValue += val;
        } else {
          activeValue += val;
          activeCogsOnDay += avg30 * p.hpp;
        }
      }

      // Fill Rate harian
      const refDailyRate = Math.max(avg30, p.smartAvg);
      const isStockout = stock <= 0 && refDailyRate > 0;
      const fulfilled = salesToday;
      const lost = isStockout ? Math.max(0, refDailyRate - salesToday) : 0;
      const demand = fulfilled + lost;
      if (demand > 0) {
        dayAllFulfilled += fulfilled;
        dayAllDemand += demand;
        if (p.isWinningOrFast) {
          dayWinFulfilled += fulfilled;
          dayWinDemand += demand;
          if (lost > 0.25) {
            totalLostWinningUnits += lost;
            totalEstLostMargin += lost * (p.hpp > 0 ? p.hpp : 0) * EST_MARGIN_RATE;
          }
        }
        if (lost >= 0.5) {
          stockoutSkus.push({
            productId: p.id,
            sku: p.sku,
            name: p.name,
            lostUnits: Math.round(lost),
          });
        }
      }
    }

    totalWinFulfilled += dayWinFulfilled;
    totalWinDemand += dayWinDemand;
    totalAllFulfilled += dayAllFulfilled;
    totalAllDemand += dayAllDemand;

    const totalVal = activeValue + slowValue + deadValue;
    const nonFossilTotal = Math.max(0, totalVal - fossilValue);
    dailyCapital.push({
      date: formatIsoDateUtc(dayMs),
      activeValue: Math.round(activeValue),
      slowValue: Math.round(slowValue),
      deadValue: Math.round(deadValue),
      fossilValue: Math.round(fossilValue),
      totalValue: Math.round(totalVal),
      nonFossilTotal: Math.round(nonFossilTotal),
    });

    const winningPct = dayWinDemand > 0 ? round1((dayWinFulfilled / dayWinDemand) * 100) : 100;
    const allPct = dayAllDemand > 0 ? round1((dayAllFulfilled / dayAllDemand) * 100) : 100;
    dailyFillRate.push({
      date: formatIsoDateUtc(dayMs),
      winningPct,
      allPct,
      fulfilledUnits: Math.round(dayAllFulfilled),
      unfulfilledUnits: Math.round(Math.max(0, dayAllDemand - dayAllFulfilled)),
      topStockoutSkus: stockoutSkus.sort((a, b) => b.lostUnits - a.lostUnits).slice(0, 3),
    });

    dioSeries.push(activeCogsOnDay > 0 ? round1(activeValue / activeCogsOnDay) : 0);
  }

  const salesLookup = buildSalesQtyLookup(
    salesRows.map((s) => ({ productId: s.productId, date: new Date(s.dayMs), quantity: s.quantity })),
  );
  const poQuality = computePoQualityMetrics({ pos, salesLookup, daySeriesMs });
  const supplierRanking = computeSupplierLeadRanking(pos, todayDayMs);

  const lastPo = poQuality.dailyPoQuality[poQuality.dailyPoQuality.length - 1];
  const prevPoIdx = Math.max(0, poQuality.dailyPoQuality.length - 15);
  const prevPo = poQuality.dailyPoQuality.length >= 15 ? poQuality.dailyPoQuality[prevPoIdx] : null;

  const lastFill = dailyFillRate[dailyFillRate.length - 1];
  const prevFill = dailyFillRate.length >= 15 ? dailyFillRate[prevPoIdx] : null;

  const lastCap = dailyCapital[dailyCapital.length - 1];
  let dailyActiveCogs = 0;
  for (const p of products) {
    if ((p.currentStatus === "HEALTHY" || p.currentStatus === "REORDER") && p.smartAvg > 0 && p.hpp > 0) {
      dailyActiveCogs += p.smartAvg * p.hpp;
    }
  }
  const activeStockValue = lastCap?.activeValue ?? 0;
  const dioActiveDays = dailyActiveCogs > 0 ? round1(activeStockValue / dailyActiveCogs) : 0;
  const prevDio = dioSeries.length >= 15 ? dioSeries[prevPoIdx] : null;

  const productById = new Map(products.map((p) => [p.id, p]));
  const rtsSkus = new Set<string>();
  let rtsUnits = 0;
  let rtsValue = 0;
  for (const ret of returns30d) {
    const p = productById.get(ret.productId);
    if (!p) continue;
    if (p.currentStatus === "SLOW_MOVING" || p.currentStatus === "DEAD_STOCK") {
      rtsUnits += ret.quantity;
      rtsValue += ret.quantity * (p.hpp > 0 ? p.hpp : 0);
      rtsSkus.add(p.id);
    }
  }
  const rtsToSlowDead: RtsToSlowDeadSummary = {
    units: rtsUnits,
    value: Math.round(rtsValue),
    skuCount: rtsSkus.size,
    windowDays: 30,
  };

  return {
    generatedAt: new Date().toISOString(),
    rangeDays,
    warehouseId: input.warehouseId,
    warehouseName: input.warehouseName,
    warehouses: input.warehouses,
    kpis: {
      poStuckPct: lastPo?.stuckPct ?? 0,
      poStuckValue: lastPo?.stuckValue ?? 0,
      poMaturedValue: lastPo?.maturedValue ?? 0,
      poStuckDelta:
        lastPo?.stuckPct != null && prevPo?.stuckPct != null
          ? round1(lastPo.stuckPct - prevPo.stuckPct)
          : null,
      poOverridePct: lastPo?.overridePct ?? 0,
      poOverrideValue: lastPo?.overrideValue ?? 0,
      poTotalValue: lastPo?.totalPoValue ?? 0,
      poOverrideCount: poQuality.latestOverrideCount,
      poTotalCount: poQuality.latestTotalPoCount,
      poOverrideDelta:
        lastPo?.overridePct != null && prevPo?.overridePct != null
          ? round1(lastPo.overridePct - prevPo.overridePct)
          : null,
      fillRateWinningPct: totalWinDemand > 0 ? round1((totalWinFulfilled / totalWinDemand) * 100) : 100,
      fillRateAllPct: totalAllDemand > 0 ? round1((totalAllFulfilled / totalAllDemand) * 100) : 100,
      estLostMargin: Math.round(totalEstLostMargin),
      lostUnitsWinning: Math.round(totalLostWinningUnits),
      fillRateDelta:
        lastFill && prevFill ? round1(lastFill.winningPct - prevFill.winningPct) : null,
      dioActiveDays,
      activeStockValue,
      dailyActiveCogs: Math.round(dailyActiveCogs),
      dioDelta: prevDio != null ? round1(dioActiveDays - prevDio) : null,
    },
    dailyCapital,
    dailyFillRate,
    dailyPoQuality: poQuality.dailyPoQuality,
    agingBuckets: computeAgingBuckets(products, lastSaleDayByProduct, todayDayMs),
    rtsToSlowDead,
    monthlyLiquidation: computeMonthlyLiquidation(todayDayMs, products, salesByProdDay, codUnitPriceByProduct),
    supplierRanking,
    topStuckPos: poQuality.topStuckPos,
    recentOverrides: poQuality.recentOverrides,
  };
}

export function normalizeUtcDateToDayMs(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function normalizeTimestampToWibDayMs(d: Date): number {
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
}
