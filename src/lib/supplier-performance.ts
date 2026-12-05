/** Minimal PO diterima sebelum angka supplier dipakai sebagai perbandingan. */
export const MIN_RELIABLE_RECEIVED = 10;
/** Minimal PO diterima untuk periode evaluasi 90 hari terakhir. */
export const MIN_RELIABLE_90D = 3;

export type ReceivedItemInput = {
  quantity: number;
  receivedQty: number | null;
  damagedQty: number;
  sku: string;
  name: string;
};

export type ReceivedPoInput = {
  id: string;
  poNumber: string;
  orderDate: Date;
  receivedDate: Date | null;
  items: ReceivedItemInput[];
};

export type GapPo = {
  id: string;
  poNumber: string;
  orderDate: string;
  receivedDate: string | null;
  orderedQty: number;
  stockedQty: number;
  damagedQty: number;
  shortQty: number;
  gapQty: number;
};

export type MonthLead = {
  month: string;
  medianDays: number;
  count: number;
};

export type SupplierStats = {
  receivedCount: number;
  medianLeadDays: number | null;
  meanLeadDays: number | null;
  orderedQty: number;
  stockedQty: number;
  gapQty: number;
  gapPct: number | null;
  posWithGap: number;
  posWithGapPct: number | null;
  damagedQty: number;
  damagedPct: number | null;
  reliable: boolean;
  monthly: MonthLead[];
  gapPos: GapPo[];
  skus: { sku: string; name: string }[];
};

export function leadDays(orderDate: Date, receivedDate: Date): number | null {
  const days = (receivedDate.getTime() - orderDate.getTime()) / 86_400_000;
  if (!Number.isFinite(days) || days < 0) return null;
  return days;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function jakartaMonth(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value ?? "0000";
  const month = parts.find((part) => part.type === "month")?.value ?? "00";
  return `${year}-${month}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function summarizeReceived(
  pos: ReceivedPoInput[],
  options?: { minReliable?: number },
): SupplierStats {
  const leads: number[] = [];
  const byMonth = new Map<string, number[]>();
  let orderedQty = 0;
  let stockedQty = 0;
  let gapQty = 0;
  let damagedQty = 0;
  let posWithGap = 0;
  const gapPos: GapPo[] = [];
  const skuMap = new Map<string, string>();

  for (const po of pos) {
    if (po.receivedDate) {
      const days = leadDays(po.orderDate, po.receivedDate);
      if (days != null) {
        leads.push(days);
        const month = jakartaMonth(po.receivedDate);
        const bucket = byMonth.get(month) ?? [];
        bucket.push(days);
        byMonth.set(month, bucket);
      }
    }

    let poOrdered = 0;
    let poStocked = 0;
    let poDamaged = 0;
    for (const item of po.items) {
      const stocked = item.receivedQty ?? item.quantity;
      const damaged = Math.max(0, item.damagedQty || 0);
      poOrdered += item.quantity;
      poStocked += stocked;
      poDamaged += damaged;
      if (item.sku) skuMap.set(item.sku, item.name);
    }
    const poGap = Math.max(0, poOrdered - poStocked);
    orderedQty += poOrdered;
    stockedQty += poStocked;
    gapQty += poGap;
    damagedQty += poDamaged;
    if (poGap > 0) {
      posWithGap += 1;
      gapPos.push({
        id: po.id,
        poNumber: po.poNumber,
        orderDate: po.orderDate.toISOString(),
        receivedDate: po.receivedDate ? po.receivedDate.toISOString() : null,
        orderedQty: poOrdered,
        stockedQty: poStocked,
        damagedQty: poDamaged,
        shortQty: Math.max(0, poGap - poDamaged),
        gapQty: poGap,
      });
    }
  }

  const receivedCount = pos.length;
  const minReliable = options?.minReliable ?? MIN_RELIABLE_RECEIVED;
  const reliable = receivedCount >= minReliable;
  const monthly = reliable
    ? [...byMonth.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([month, days]) => ({
          month,
          medianDays: round2(median(days) ?? 0),
          count: days.length,
        }))
    : [];

  return {
    receivedCount,
    medianLeadDays: leads.length ? round2(median(leads) ?? 0) : null,
    meanLeadDays: leads.length ? round2(leads.reduce((sum, days) => sum + days, 0) / leads.length) : null,
    orderedQty,
    stockedQty,
    gapQty,
    gapPct: orderedQty > 0 ? round1((100 * gapQty) / orderedQty) : null,
    posWithGap,
    posWithGapPct: receivedCount > 0 ? round1((100 * posWithGap) / receivedCount) : null,
    damagedQty,
    damagedPct: orderedQty > 0 ? round1((100 * damagedQty) / orderedQty) : null,
    reliable,
    monthly,
    gapPos: gapPos.sort((a, b) => b.gapQty - a.gapQty || b.orderDate.localeCompare(a.orderDate)),
    skus: [...skuMap.entries()]
      .map(([sku, name]) => ({ sku, name }))
      .sort((a, b) => a.sku.localeCompare(b.sku)),
  };
}
