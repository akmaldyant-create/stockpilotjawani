import fs from "node:fs";
import { PrismaClient } from "@prisma/client";

export interface AbsPctTolerance {
  abs: number;
  pct?: number;
  /** "max" = batas selisih adalah max(abs, round(pct * expected)). Selain itu hanya abs. */
  mode?: "abs" | "max";
}

export interface CountSnapshot {
  product: { total: number; active: number };
  warehouse: { total: number; active: number };
  pendingReturnBelumDiterima: {
    total: number;
    byWarehouse: Record<string, number>;
  };
  tolerance: {
    productTotal: AbsPctTolerance;
    productActive: AbsPctTolerance;
    warehouseTotal: AbsPctTolerance;
    warehouseActive: AbsPctTolerance;
    pendingReturnBelumDiterima: AbsPctTolerance;
    pendingReturnByWarehouse: AbsPctTolerance;
  };
}

export interface LiveCounts {
  productTotal: number;
  productActive: number;
  warehouseTotal: number;
  warehouseActive: number;
  pendingTotal: number;
  pendingByWarehouse: Record<string, number>;
}

export function allowedDelta(expected: number, rule: AbsPctTolerance): number {
  if (rule.mode === "max" && typeof rule.pct === "number") {
    return Math.max(rule.abs, Math.round(Math.abs(expected) * rule.pct));
  }
  return rule.abs;
}

export function withinTolerance(actual: number, expected: number, rule: AbsPctTolerance): boolean {
  return Math.abs(actual - expected) <= allowedDelta(expected, rule);
}

function line(label: string, actual: number, expected: number, rule: AbsPctTolerance): string | null {
  const delta = allowedDelta(expected, rule);
  if (Math.abs(actual - expected) <= delta) return null;
  return `${label}: sekarang ${actual}, snapshot ${expected}, batas ±${delta}`;
}

/** Daftar selisih di luar toleransi. Kosong berarti lolos. */
export function countDiffs(snapshot: CountSnapshot, live: LiveCounts): string[] {
  const rule = snapshot.tolerance;
  const diffs = [
    line("product.total", live.productTotal, snapshot.product.total, rule.productTotal),
    line("product.active", live.productActive, snapshot.product.active, rule.productActive),
    line("warehouse.total", live.warehouseTotal, snapshot.warehouse.total, rule.warehouseTotal),
    line("warehouse.active", live.warehouseActive, snapshot.warehouse.active, rule.warehouseActive),
    line(
      "pendingReturnBelumDiterima.total",
      live.pendingTotal,
      snapshot.pendingReturnBelumDiterima.total,
      rule.pendingReturnBelumDiterima,
    ),
  ].filter((item): item is string => item !== null);

  const names = new Set([
    ...Object.keys(snapshot.pendingReturnBelumDiterima.byWarehouse),
    ...Object.keys(live.pendingByWarehouse),
  ]);
  for (const name of [...names].sort()) {
    const expected = snapshot.pendingReturnBelumDiterima.byWarehouse[name] ?? 0;
    const actual = live.pendingByWarehouse[name] ?? 0;
    const diff = line(`pendingReturn.${name}`, actual, expected, rule.pendingReturnByWarehouse);
    if (diff) diffs.push(diff);
  }
  return diffs;
}

function asInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value);
  throw new Error("Hasil SELECT bukan bilangan bulat.");
}

function isTolerance(value: unknown): value is AbsPctTolerance {
  if (!value || typeof value !== "object") return false;
  const record = value as { abs?: unknown; pct?: unknown; mode?: unknown };
  if (typeof record.abs !== "number" || !Number.isFinite(record.abs)) return false;
  if (record.pct !== undefined && (typeof record.pct !== "number" || !Number.isFinite(record.pct))) return false;
  return record.mode === undefined || record.mode === "abs" || record.mode === "max";
}

function isCountPair(value: unknown): value is { total: number; active: number } {
  if (!value || typeof value !== "object") return false;
  const record = value as { total?: unknown; active?: unknown };
  return typeof record.total === "number" && typeof record.active === "number";
}

/** Membaca field counts dari docs/migration/baseline-vercel.json. */
export function parseCountSnapshot(raw: unknown): CountSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const counts = (raw as { counts?: unknown }).counts;
  if (!counts || typeof counts !== "object") return null;
  const record = counts as {
    product?: unknown;
    warehouse?: unknown;
    pendingReturnBelumDiterima?: unknown;
    tolerance?: unknown;
  };
  const pending = record.pendingReturnBelumDiterima;
  const tolerance = record.tolerance;
  if (!isCountPair(record.product) || !isCountPair(record.warehouse)) return null;
  if (!pending || typeof pending !== "object") return null;
  const pendingRecord = pending as { total?: unknown; byWarehouse?: unknown };
  if (typeof pendingRecord.total !== "number" || !pendingRecord.byWarehouse || typeof pendingRecord.byWarehouse !== "object") {
    return null;
  }
  const byWarehouse: Record<string, number> = {};
  for (const [name, qty] of Object.entries(pendingRecord.byWarehouse)) {
    if (typeof qty !== "number") return null;
    byWarehouse[name] = qty;
  }
  if (!tolerance || typeof tolerance !== "object") return null;
  const rules = tolerance as Record<string, unknown>;
  const keys = [
    "productTotal",
    "productActive",
    "warehouseTotal",
    "warehouseActive",
    "pendingReturnBelumDiterima",
    "pendingReturnByWarehouse",
  ] as const;
  if (!keys.every((key) => isTolerance(rules[key]))) return null;
  return {
    product: record.product,
    warehouse: record.warehouse,
    pendingReturnBelumDiterima: { total: pendingRecord.total, byWarehouse },
    tolerance: {
      productTotal: rules.productTotal as AbsPctTolerance,
      productActive: rules.productActive as AbsPctTolerance,
      warehouseTotal: rules.warehouseTotal as AbsPctTolerance,
      warehouseActive: rules.warehouseActive as AbsPctTolerance,
      pendingReturnBelumDiterima: rules.pendingReturnBelumDiterima as AbsPctTolerance,
      pendingReturnByWarehouse: rules.pendingReturnByWarehouse as AbsPctTolerance,
    },
  };
}

export function loadCountSnapshot(filePath: string): CountSnapshot | null {
  if (!fs.existsSync(filePath)) return null;
  return parseCountSnapshot(JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown);
}

export function dbAvailable(): boolean {
  return typeof process.env.DATABASE_URL === "string" && process.env.DATABASE_URL.length > 0;
}

/**
 * SELECT read-only. Pesan error tidak dikembalikan karena bisa memuat host database.
 */
export async function readLiveCounts(): Promise<LiveCounts> {
  const prisma = new PrismaClient({ log: [] });
  try {
    const totals = await prisma.$queryRaw<Array<{
      product_total: unknown;
      product_active: unknown;
      warehouse_total: unknown;
      warehouse_active: unknown;
      pending_total: unknown;
    }>>`
      SELECT
        (SELECT COUNT(*)::int FROM "Product") AS product_total,
        (SELECT COUNT(*)::int FROM "Product" WHERE "isActive" = true) AS product_active,
        (SELECT COUNT(*)::int FROM "Warehouse") AS warehouse_total,
        (SELECT COUNT(*)::int FROM "Warehouse" WHERE "isActive" = true) AS warehouse_active,
        (SELECT COUNT(*)::int FROM "PendingReturn" WHERE "receivedAt" IS NULL) AS pending_total
    `;
    const byWarehouse = await prisma.$queryRaw<Array<{ name: unknown; n: unknown }>>`
      SELECT w.name AS name, COUNT(*)::int AS n
      FROM "PendingReturn" p
      JOIN "Warehouse" w ON w.id = p."warehouseId"
      WHERE p."receivedAt" IS NULL
      GROUP BY w.name
    `;
    const row = totals[0];
    if (!row) throw new Error("SELECT kosong.");
    const pendingByWarehouse: Record<string, number> = {};
    for (const item of byWarehouse) {
      if (typeof item.name !== "string" || item.name.length === 0) {
        throw new Error("Nama gudang kosong.");
      }
      pendingByWarehouse[item.name] = asInt(item.n);
    }
    return {
      productTotal: asInt(row.product_total),
      productActive: asInt(row.product_active),
      warehouseTotal: asInt(row.warehouse_total),
      warehouseActive: asInt(row.warehouse_active),
      pendingTotal: asInt(row.pending_total),
      pendingByWarehouse,
    };
  } finally {
    await prisma.$disconnect();
  }
}
