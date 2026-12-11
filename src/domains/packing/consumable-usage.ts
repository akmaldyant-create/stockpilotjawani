export const CONSUMABLE_USAGE_REF_PREFIX = "CONSUMABLE_USAGE:";
export const CONSUMABLE_MAX_BACKDATE_DAYS = 2;

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ParsedWibDate {
  dateStr: string;
  year: number;
  month: number;
  day: number;
  localDate: Date;
  utcMidnight: Date;
  startUtc: Date;
  endUtcExclusive: Date;
}

export type ParseWibDateResult =
  | { ok: true; value: ParsedWibDate }
  | { ok: false; error: string };

export function todayWibDateStr(now: Date = new Date()): string {
  return new Date(now.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) return dateStr;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function parseWibDateString(
  raw?: string | null,
  fallbackNow: Date = new Date(),
): ParseWibDateResult {
  const candidate = (raw ?? "").trim() || todayWibDateStr(fallbackNow);
  const match = DATE_PATTERN.exec(candidate);
  if (!match) {
    return { ok: false, error: "Format tanggal harus YYYY-MM-DD" };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMidnight = new Date(Date.UTC(year, month - 1, day));
  if (
    utcMidnight.getUTCFullYear() !== year
    || utcMidnight.getUTCMonth() !== month - 1
    || utcMidnight.getUTCDate() !== day
  ) {
    return { ok: false, error: "Tanggal tidak valid" };
  }

  const startUtc = new Date(utcMidnight.getTime() - WIB_OFFSET_MS);
  const endUtcExclusive = new Date(startUtc.getTime() + MS_PER_DAY);
  const localDate = new Date(year, month - 1, day);

  return {
    ok: true,
    value: {
      dateStr: candidate,
      year,
      month,
      day,
      localDate,
      utcMidnight,
      startUtc,
      endUtcExclusive,
    },
  };
}

export function validateWriteDateWindow(
  dateStr: string,
  now: Date = new Date(),
): { ok: true; minDate: string; maxDate: string } | { ok: false; error: string } {
  const maxDate = todayWibDateStr(now);
  const minDate = addDaysToDateStr(maxDate, -CONSUMABLE_MAX_BACKDATE_DAYS);

  if (dateStr > maxDate) {
    return { ok: false, error: "Tanggal pemakaian tidak boleh di masa depan" };
  }
  if (dateStr < minDate) {
    return {
      ok: false,
      error: `Input susulan maksimal ${CONSUMABLE_MAX_BACKDATE_DAYS} hari ke belakang (${minDate})`,
    };
  }
  return { ok: true, minDate, maxDate };
}

export function buildConsumableUsageRef(dateStr: string): string {
  return `${CONSUMABLE_USAGE_REF_PREFIX}${dateStr}`;
}

export function parseConsumableUsageDateFromRef(ref: string | null | undefined): string | null {
  if (!ref || !ref.startsWith(CONSUMABLE_USAGE_REF_PREFIX)) return null;
  const datePart = ref.slice(CONSUMABLE_USAGE_REF_PREFIX.length).trim();
  return DATE_PATTERN.test(datePart) ? datePart : null;
}

export interface ConsumableProductGuard {
  id: string;
  sku: string;
  name: string;
  isActive: boolean;
  isConsumable: boolean;
}

export interface RawConsumableUsageItem {
  productId?: unknown;
  quantity?: unknown;
}

export interface ValidatedConsumableUsageItem {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
}

export function validateConsumableUsageItems(
  rawItems: unknown,
  productById: ReadonlyMap<string, ConsumableProductGuard>,
):
  | { ok: true; items: ValidatedConsumableUsageItem[] }
  | { ok: false; error: string } {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { ok: false, error: "Pilih minimal 1 SKU kemasan dengan jumlah > 0" };
  }

  const aggregated = new Map<string, number>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "Format item kemasan tidak valid" };
    }
    const { productId, quantity } = raw as RawConsumableUsageItem;
    const cleanId = typeof productId === "string" ? productId.trim() : "";
    const qty = typeof quantity === "number" ? quantity : Number(quantity);

    if (!cleanId) {
      return { ok: false, error: "Produk kemasan wajib dipilih" };
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      return { ok: false, error: "Jumlah pemakaian harus bilangan bulat lebih dari 0" };
    }
    aggregated.set(cleanId, (aggregated.get(cleanId) ?? 0) + qty);
  }

  const validated: ValidatedConsumableUsageItem[] = [];
  for (const [productId, quantity] of aggregated.entries()) {
    const product = productById.get(productId);
    if (!product || !product.isActive) {
      return { ok: false, error: "Produk kemasan tidak ditemukan atau nonaktif" };
    }
    if (!product.isConsumable) {
      return {
        ok: false,
        error: `SKU ${product.sku} bukan bahan kemasan. Barang jualan hanya boleh keluar lewat Scan Packing.`,
      };
    }
    validated.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      quantity,
    });
  }

  return { ok: true, items: validated };
}
