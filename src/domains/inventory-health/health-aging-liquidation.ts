import type { AgingBucketRow, MonthlyLiquidationRow } from "./types";

const MS_PER_DAY = 86_400_000;
const FALLBACK_LIQUIDATION_RECOVERY = 0.85;
const COD_NET_FACTOR = 0.88;
const MONTH_NAMES_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];

export interface AgingLiquidationProduct {
  id: string;
  hpp: number;
  currentStock: number;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  const name = MONTH_NAMES_ID[(m || 1) - 1] ?? String(m);
  return `${name} ${String(y).slice(-2)}`;
}

export function computeAgingBuckets(
  products: readonly AgingLiquidationProduct[],
  lastSaleDayByProduct: ReadonlyMap<string, number>,
  todayDayMs: number,
): AgingBucketRow[] {
  const defs: Array<{ key: AgingBucketRow["key"]; label: string; hint: string }> = [
    { key: "0-14", label: "Aktif (0–14h)", hint: "Laku dalam 2 minggu terakhir" },
    { key: "15-30", label: "Mendingin (15–30h)", hint: "Masih bisa diselamatkan lewat promo/iklan" },
    { key: "31-60", label: "Baru Mati (31–60h)", hint: "Nol order >1 bulan" },
    { key: "61-90", label: "Mati Lama (61–90h)", hint: "Stok menumpuk 2–3 bulan" },
    { key: "gt90", label: "Fosil (>90h)", hint: "Modal membeku >3 bulan" },
    { key: "never", label: "Belum Pernah Laku", hint: "Tidak ada riwayat penjualan" },
  ];

  const buckets = new Map<AgingBucketRow["key"], AgingBucketRow>(
    defs.map((d) => [d.key, { ...d, skuCount: 0, units: 0, value: 0, pctValue: 0 }]),
  );

  let totalValue = 0;
  for (const p of products) {
    if (p.currentStock <= 0) continue;
    const val = p.currentStock * (p.hpp > 0 ? p.hpp : 0);
    totalValue += val;
    const lastDay = lastSaleDayByProduct.get(p.id) ?? null;
    let key: AgingBucketRow["key"] = "never";
    if (lastDay !== null) {
      const age = Math.max(0, Math.floor((todayDayMs - lastDay) / MS_PER_DAY));
      if (age <= 14) key = "0-14";
      else if (age <= 30) key = "15-30";
      else if (age <= 60) key = "31-60";
      else if (age <= 90) key = "61-90";
      else key = "gt90";
    }
    const row = buckets.get(key)!;
    row.skuCount += 1;
    row.units += p.currentStock;
    row.value += val;
  }

  return defs.map((d) => {
    const row = buckets.get(d.key)!;
    return {
      ...row,
      value: Math.round(row.value),
      pctValue: totalValue > 0 ? round1((row.value / totalValue) * 100) : 0,
    };
  });
}

export function computeMonthlyLiquidation(
  todayDayMs: number,
  products: readonly AgingLiquidationProduct[],
  salesByProdDay: ReadonlyMap<string, ReadonlyMap<number, number>>,
  codUnitPriceByProduct: ReadonlyMap<string, number>,
): MonthlyLiquidationRow[] {
  const productById = new Map(products.map((p) => [p.id, p]));
  const todayDate = new Date(todayDayMs);
  const baseYear = todayDate.getUTCFullYear();
  const baseMonth = todayDate.getUTCMonth();

  const months: { month: string; startMs: number; endMs: number }[] = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(baseYear, baseMonth - offset, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const startMs = Date.UTC(y, m, 1);
    const nextStartMs = Date.UTC(y, m + 1, 1);
    const endMs = Math.min(todayDayMs, nextStartMs - MS_PER_DAY);
    const month = `${y}-${String(m + 1).padStart(2, "0")}`;
    months.push({ month, startMs, endMs });
  }

  return months.map(({ month, startMs, endMs }) => {
    const priorStartMs = startMs - 30 * MS_PER_DAY;
    let liquidatedUnits = 0;
    let hppCair = 0;
    let estNetCash = 0;
    let estimated = false;

    for (const [productId, dayMap] of salesByProdDay.entries()) {
      const p = productById.get(productId);
      if (!p || p.hpp <= 0) continue;
      let priorSales = 0;
      let monthSales = 0;
      for (const [dayMs, qty] of dayMap.entries()) {
        if (dayMs >= priorStartMs && dayMs < startMs) priorSales += qty;
        else if (dayMs >= startMs && dayMs <= endMs) monthSales += qty;
      }
      if (priorSales === 0 && monthSales > 0) {
        liquidatedUnits += monthSales;
        const hppVal = monthSales * p.hpp;
        hppCair += hppVal;
        const codPrice = codUnitPriceByProduct.get(productId);
        if (codPrice && codPrice > 0) {
          estNetCash += monthSales * codPrice * COD_NET_FACTOR;
        } else {
          estNetCash += hppVal * FALLBACK_LIQUIDATION_RECOVERY;
          estimated = true;
        }
      }
    }

    const roundedHpp = Math.round(hppCair);
    const roundedCash = Math.round(estNetCash);
    return {
      month,
      label: formatMonthLabel(month),
      liquidatedUnits,
      hppCair: roundedHpp,
      estNetCash: roundedCash,
      netDiff: roundedCash - roundedHpp,
      recoveryPct: roundedHpp > 0 ? round1((roundedCash / roundedHpp) * 100) : 0,
      estimated,
    };
  });
}
