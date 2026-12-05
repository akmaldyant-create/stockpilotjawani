import { parseOverrideNote } from "@/domains/rop/po-override";
import { computePercentile } from "@/domains/rop/rop-v4-engine";
import type {
  DailyPoQualityPoint,
  RecentOverridePoRow,
  SupplierLeadRankingRow,
  TopStuckPoRow,
} from "./types";

const MS_PER_DAY = 86_400_000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export interface HealthPoItemRecord {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  receivedQty: number | null;
  unitCost: number;
}

export interface HealthPoRecord {
  id: string;
  poNumber: string;
  status: string;
  orderDate: Date;
  receivedDate: Date | null;
  supplierId: string | null;
  supplierName: string | null;
  warehouseId: string | null;
  note: string | null;
  totalInvoice: number | null;
  items: HealthPoItemRecord[];
}

export interface SalesQtyLookup {
  sumRange(productId: string, startDayUtcMs: number, endDayUtcMs: number): number;
}

export function wibDayStartMs(date: Date): number {
  const shifted = new Date(date.getTime() + WIB_OFFSET_MS);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
}

export function formatIsoDateUtc(dayMs: number): string {
  return new Date(dayMs).toISOString().slice(0, 10);
}

export function buildSalesQtyLookup(
  salesRows: readonly { productId: string; date: Date; quantity: number }[],
): SalesQtyLookup {
  const byProduct = new Map<string, Map<number, number>>();
  for (const row of salesRows) {
    if (!Number.isFinite(row.quantity) || row.quantity <= 0) continue;
    const dayMs = Date.UTC(row.date.getUTCFullYear(), row.date.getUTCMonth(), row.date.getUTCDate());
    let map = byProduct.get(row.productId);
    if (!map) {
      map = new Map<number, number>();
      byProduct.set(row.productId, map);
    }
    map.set(dayMs, (map.get(dayMs) ?? 0) + row.quantity);
  }

  return {
    sumRange(productId: string, startDayUtcMs: number, endDayUtcMs: number): number {
      const map = byProduct.get(productId);
      if (!map) return 0;
      let total = 0;
      for (const [dayMs, qty] of map.entries()) {
        if (dayMs >= startDayUtcMs && dayMs <= endDayUtcMs) {
          total += qty;
        }
      }
      return total;
    },
  };
}

interface MaturedBatch {
  poId: string;
  poNumber: string;
  receivedDayMs: number;
  receivedDateIso: string;
  supplierName: string;
  productId: string;
  sku: string;
  name: string;
  receivedQty: number;
  value: number;
}

function poValue(po: HealthPoRecord): number {
  const itemSum = po.items.reduce((s, it) => s + it.unitCost * (it.receivedQty ?? it.quantity), 0);
  if (po.totalInvoice != null && Number.isFinite(po.totalInvoice) && po.totalInvoice > 0) {
    return po.totalInvoice;
  }
  return itemSum;
}

function detectOverridePo(
  po: HealthPoRecord,
  salesLookup: SalesQtyLookup,
): { isOverride: boolean; source: "TAGGED" | "ZERO_SALES_7D"; requester: string; reason: string; requestedQty: number | null; suggestedQty: number | null } | null {
  const parsed = parseOverrideNote(po.note);
  if (parsed) {
    return {
      isOverride: true,
      source: "TAGGED",
      requester: parsed.requester,
      reason: parsed.reason,
      requestedQty: parsed.requestedQty,
      suggestedQty: parsed.suggestedQty,
    };
  }
  if (po.items.length === 0) return null;
  const orderDayMs = wibDayStartMs(po.orderDate);
  const start7d = orderDayMs - 7 * MS_PER_DAY;
  const endPrev = orderDayMs - MS_PER_DAY;
  let allZeroSales = true;
  let totalQty = 0;
  for (const item of po.items) {
    totalQty += item.quantity;
    if (salesLookup.sumRange(item.productId, start7d, endPrev) > 0) {
      allZeroSales = false;
      break;
    }
  }
  if (!allZeroSales) return null;
  return {
    isOverride: true,
    source: "ZERO_SALES_7D",
    requester: "Historis (tanpa tag)",
    reason: "0 penjualan 7 hari sebelum PO dibuat",
    requestedQty: totalQty,
    suggestedQty: 0,
  };
}

/** Hitung seri harian PO Nyangkut (matang >=14h, rolling 30h) + PO Override Rate + daftar top. */
export function computePoQualityMetrics(params: {
  pos: readonly HealthPoRecord[];
  salesLookup: SalesQtyLookup;
  daySeriesMs: readonly number[];
}): {
  dailyPoQuality: DailyPoQualityPoint[];
  topStuckPos: TopStuckPoRow[];
  recentOverrides: RecentOverridePoRow[];
  latestOverrideCount: number;
  latestTotalPoCount: number;
} {
  const { pos, salesLookup, daySeriesMs } = params;
  const validPos = pos.filter((p) => p.status !== "CANCELLED");

  // Siapkan batch PO diterima untuk metrik PO Nyangkut
  const receivedBatches: MaturedBatch[] = [];
  for (const po of validPos) {
    if (po.status !== "RECEIVED" || !po.receivedDate) continue;
    const receivedDayMs = wibDayStartMs(po.receivedDate);
    const receivedDateIso = formatIsoDateUtc(receivedDayMs);
    for (const item of po.items) {
      const receivedQty = item.receivedQty ?? item.quantity;
      if (receivedQty <= 0 || item.unitCost <= 0) continue;
      receivedBatches.push({
        poId: po.id,
        poNumber: po.poNumber,
        receivedDayMs,
        receivedDateIso,
        supplierName: po.supplierName ?? "Tanpa supplier",
        productId: item.productId,
        sku: item.sku,
        name: item.name,
        receivedQty,
        value: receivedQty * item.unitCost,
      });
    }
  }

  // Kelompokkan per produk secara kronologis untuk alokasi penjualan FIFO agar batch sama tidak double-count
  const batchesByProduct = new Map<string, MaturedBatch[]>();
  for (const batch of receivedBatches) {
    const list = batchesByProduct.get(batch.productId) ?? [];
    list.push(batch);
    batchesByProduct.set(batch.productId, list);
  }
  for (const list of batchesByProduct.values()) {
    list.sort((a, b) => a.receivedDayMs - b.receivedDayMs);
  }

  function evaluateStuckOnDay(evalDayMs: number): {
    stuckPct: number | null;
    stuckValue: number;
    maturedValue: number;
    stuckRows: TopStuckPoRow[];
  } {
    const maxReceivedDayMs = evalDayMs - 14 * MS_PER_DAY;
    const minReceivedDayMs = evalDayMs - 44 * MS_PER_DAY;
    let maturedValue = 0;
    let stuckValue = 0;
    const stuckRows: TopStuckPoRow[] = [];

    for (const [productId, list] of batchesByProduct.entries()) {
      const activeWindowBatches = list.filter(
        (b) => b.receivedDayMs <= maxReceivedDayMs && b.receivedDayMs > minReceivedDayMs,
      );
      if (activeWindowBatches.length === 0) continue;
      const earliestDayMs = activeWindowBatches[0].receivedDayMs;
      let availableSales = salesLookup.sumRange(productId, earliestDayMs, evalDayMs);

      for (const batch of activeWindowBatches) {
        const allocatedSold = Math.min(batch.receivedQty, Math.max(0, availableSales));
        availableSales = Math.max(0, availableSales - allocatedSold);
        const sellThrough = allocatedSold / batch.receivedQty;
        maturedValue += batch.value;
        if (sellThrough < 0.5) {
          stuckValue += batch.value;
          stuckRows.push({
            poId: batch.poId,
            poNumber: batch.poNumber,
            receivedDate: batch.receivedDateIso,
            supplierName: batch.supplierName,
            productId: batch.productId,
            sku: batch.sku,
            name: batch.name,
            receivedQty: batch.receivedQty,
            soldQty: Math.round(allocatedSold),
            sellThroughPct: Math.round(sellThrough * 1000) / 10,
            stuckValue: Math.round(batch.value),
          });
        }
      }
    }

    const stuckPct = maturedValue > 0 ? Math.round((stuckValue / maturedValue) * 1000) / 10 : null;
    return {
      stuckPct,
      stuckValue: Math.round(stuckValue),
      maturedValue: Math.round(maturedValue),
      stuckRows,
    };
  }

  // Deteksi override untuk seluruh PO valid
  const poOverrideAnnotated = validPos.map((po) => ({
    po,
    orderDayMs: wibDayStartMs(po.orderDate),
    value: poValue(po),
    override: detectOverridePo(po, salesLookup),
  }));

  const dailyPoQuality: DailyPoQualityPoint[] = [];
  let latestOverrideCount = 0;
  let latestTotalPoCount = 0;

  for (let idx = 0; idx < daySeriesMs.length; idx += 1) {
    const dayMs = daySeriesMs[idx];
    const stuck = evaluateStuckOnDay(dayMs);
    const windowStartMs = dayMs - 30 * MS_PER_DAY;
    let totalPoValue = 0;
    let overrideValue = 0;
    let overrideCount = 0;
    let totalCount = 0;

    for (const entry of poOverrideAnnotated) {
      if (entry.orderDayMs > windowStartMs && entry.orderDayMs <= dayMs) {
        totalPoValue += entry.value;
        totalCount += 1;
        if (entry.override) {
          overrideValue += entry.value;
          overrideCount += 1;
        }
      }
    }

    if (idx === daySeriesMs.length - 1) {
      latestOverrideCount = overrideCount;
      latestTotalPoCount = totalCount;
    }

    const overridePct = totalPoValue > 0 ? Math.round((overrideValue / totalPoValue) * 1000) / 10 : null;
    dailyPoQuality.push({
      date: formatIsoDateUtc(dayMs),
      stuckPct: stuck.stuckPct,
      stuckValue: stuck.stuckValue,
      maturedValue: stuck.maturedValue,
      overridePct,
      overrideValue: Math.round(overrideValue),
      totalPoValue: Math.round(totalPoValue),
    });
  }

  const lastDayMs = daySeriesMs[daySeriesMs.length - 1] ?? wibDayStartMs(new Date());
  const topStuckPos = evaluateStuckOnDay(lastDayMs)
    .stuckRows.sort((a, b) => b.stuckValue - a.stuckValue)
    .slice(0, 15);

  const recentOverrides: RecentOverridePoRow[] = poOverrideAnnotated
    .filter((entry) => entry.override !== null)
    .sort((a, b) => b.po.orderDate.getTime() - a.po.orderDate.getTime())
    .slice(0, 15)
    .map((entry) => ({
      poId: entry.po.id,
      poNumber: entry.po.poNumber,
      orderDate: formatIsoDateUtc(entry.orderDayMs),
      status: entry.po.status,
      supplierName: entry.po.supplierName ?? "Tanpa supplier",
      requester: entry.override!.requester,
      reason: entry.override!.reason,
      requestedQty: entry.override!.requestedQty,
      suggestedQty: entry.override!.suggestedQty,
      totalValue: Math.round(entry.value),
      source: entry.override!.source,
    }));

  return {
    dailyPoQuality,
    topStuckPos,
    recentOverrides,
    latestOverrideCount,
    latestTotalPoCount,
  };
}

/** Ranking lead time supplier 90 hari terakhir: Median, P75, dan % telat (>4 hari). */
export function computeSupplierLeadRanking(
  pos: readonly HealthPoRecord[],
  todayDayMs: number,
): SupplierLeadRankingRow[] {
  const cutoffMs = todayDayMs - 90 * MS_PER_DAY;
  const groups = new Map<string, { supplierName: string; leads: number[] }>();

  for (const po of pos) {
    if (po.status !== "RECEIVED" || !po.receivedDate || !po.supplierId) continue;
    const receivedDayMs = wibDayStartMs(po.receivedDate);
    if (receivedDayMs < cutoffMs || receivedDayMs > todayDayMs) continue;
    const lead = (po.receivedDate.getTime() - po.orderDate.getTime()) / MS_PER_DAY;
    if (!Number.isFinite(lead) || lead < 0 || lead > 45) continue;
    const existing = groups.get(po.supplierId) ?? {
      supplierName: po.supplierName ?? "Tanpa nama",
      leads: [],
    };
    existing.leads.push(lead);
    groups.set(po.supplierId, existing);
  }

  const rows: SupplierLeadRankingRow[] = [];
  for (const [supplierId, group] of groups.entries()) {
    if (group.leads.length === 0) continue;
    const medianDays = Math.round(computePercentile(group.leads, 0.5) * 10) / 10;
    const p75Days = Math.round(computePercentile(group.leads, 0.75) * 10) / 10;
    const lateCount = group.leads.filter((d) => d > 4).length;
    const pctLateOver4d = Math.round((lateCount / group.leads.length) * 1000) / 10;
    const grade: SupplierLeadRankingRow["grade"] =
      p75Days <= 3 ? "FAST" : p75Days <= 4 ? "NORMAL" : "SLOW";
    rows.push({
      supplierId,
      supplierName: group.supplierName,
      poCount: group.leads.length,
      medianDays,
      p75Days,
      pctLateOver4d,
      grade,
    });
  }

  return rows.sort(
    (a, b) => b.p75Days - a.p75Days || b.pctLateOver4d - a.pctLateOver4d || b.poCount - a.poCount,
  );
}
