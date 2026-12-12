export const SHOPEE_KILAT_WAREHOUSE_NAME = "Shopee Kilat";
export const SHOPEE_KILAT_RETURN_WAREHOUSE_NAME = "Depok";

export const SHOPEE_KILAT_CHANNEL_RTS = "shopee_kilat";
export const SHOPEE_KILAT_CHANNEL_UNSOLD = "shopee_kilat_unsold";

export const SHOPEE_KILAT_AGING_WARNING_DAYS = 21;
export const SHOPEE_KILAT_AGING_CRITICAL_DAYS = 28;

export function isShopeeKilatWarehouseName(name: string | null | undefined): boolean {
  return (name ?? "").trim().toLowerCase() === SHOPEE_KILAT_WAREHOUSE_NAME.toLowerCase();
}

/**
 * Normalisasi pasangan SKU Induk + Nama Variasi agar line-wrap dari PDF
 * (mis. spasi sebelum/sesudah koma atau newline) tetap cocok ke ShopeeMapping.
 */
export function normalizeShopeeVariationPart(value: string): string {
  return (value ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ",")
    .trim()
    .toLowerCase();
}

export function normalizeShopeeVariationKey(skuInduk: string, namaVariasi: string): string {
  return `${normalizeShopeeVariationPart(skuInduk)}|${normalizeShopeeVariationPart(namaVariasi)}`;
}

export function exactShopeeMappingKey(skuInduk: string, namaVariasi: string): string {
  return `${(skuInduk ?? "").trim().toLowerCase()}|${(namaVariasi ?? "").trim().toLowerCase()}`;
}

export function consignmentAgeDays(sentAt: Date | string | null | undefined, now: Date = new Date()): number | null {
  if (!sentAt) return null;
  const ts = typeof sentAt === "string" ? Date.parse(sentAt) : sentAt.getTime();
  if (Number.isNaN(ts)) return null;
  const diffMs = now.getTime() - ts;
  return Math.max(0, Math.floor(diffMs / 86_400_000));
}

export function chunkArray<T>(items: readonly T[], size = 1000): T[][] {
  if (items.length === 0) return [];
  const cap = Math.max(1, Math.trunc(size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += cap) {
    chunks.push(items.slice(i, i + cap));
  }
  return chunks;
}

/**
 * Guard untuk deploy paralel Workers + migrasi Prisma: bila tabel ShopeeKilatParcel
 * belum tercipta di detik-detik awal deploy, jalur reguler tetap berjalan normal.
 */
export function isMissingKilatTableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err ? String((err as { code?: unknown }).code ?? "") : "";
  if (code === "P2021") return true;
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes("ShopeeKilatParcel") &&
    (message.includes("does not exist") || message.includes("42P01"))
  );
}
