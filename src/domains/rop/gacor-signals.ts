import type { GacorRopSignal, GacorRopStage, GacorSignalsResponse } from "./types";

const FETCH_TIMEOUT_MS = 6000;
const CACHE_TTL_MS = 60_000;
const STALE_FALLBACK_MAX_AGE_MS = 30 * 60_000;
const VALID_STAGES = new Set<GacorRopStage>([
  "TESTING",
  "WINNING",
  "WATCH_BONCOS",
  "IKLAN_MATI",
]);

let cachedSuccess: {
  fetchedAt: number;
  expiresAt: number;
  data: GacorSignalsResponse;
} | null = null;
let cacheClearGeneration = 0;

export function clearGacorSignalsCache(): void {
  cacheClearGeneration += 1;
  cachedSuccess = null;
}

export function isValidGacorSignal(value: unknown): value is GacorRopSignal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.parentSku === "string"
    && typeof candidate.stage === "string"
    && VALID_STAGES.has(candidate.stage as GacorRopStage)
    && (candidate.settledAp7d === null || typeof candidate.settledAp7d === "number")
    && typeof candidate.settledIncomplete === "boolean"
    && typeof candidate.settledSpend7d === "number"
    && typeof candidate.spendRecent3d === "number"
    && (candidate.spendToday === undefined || (typeof candidate.spendToday === "number" && Number.isFinite(candidate.spendToday)))
    && (candidate.hasManualSpend7d === undefined || typeof candidate.hasManualSpend7d === "boolean")
    && typeof candidate.adAgeDays === "number"
    && typeof candidate.firstSpendDate === "string"
  );
}

export function sanitizeGacorSignalsMap(raw: unknown): Record<string, GacorRopSignal> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, GacorRopSignal> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const normalizedKey = key.trim().toUpperCase();
    if (normalizedKey && isValidGacorSignal(value)) {
      result[normalizedKey] = {
        ...value,
        spendToday:
          typeof value.spendToday === "number" && Number.isFinite(value.spendToday)
            ? value.spendToday
            : 0,
        hasManualSpend7d: value.hasManualSpend7d === true,
      };
    }
  }
  return result;
}

export function resolveGacorAdKeyForProduct(
  product: { parentSku: string | null; sku: string },
  knownKeys: ReadonlySet<string>,
): string | null {
  // Jika parentSku eksplisit terisi, pakai langsung tanpa menebak prefix SKU
  const parentKey = (product.parentSku ?? "").trim().toUpperCase();
  if (parentKey) {
    return knownKeys.has(parentKey) ? parentKey : null;
  }

  // Fallback legacy hanya bila parentSku kosong
  const skuKey = product.sku.trim().toUpperCase();
  if (skuKey && knownKeys.has(skuKey)) {
    return skuKey;
  }

  const parts = skuKey.split("-").filter(Boolean);
  for (let len = parts.length; len >= 1; len -= 1) {
    const prefix = parts.slice(0, len).join("-");
    if (knownKeys.has(prefix)) {
      return prefix;
    }
  }

  return null;
}

export function resolveGacorSignalForProduct(
  product: { parentSku: string | null; sku: string },
  signals: Record<string, GacorRopSignal>,
): GacorRopSignal | null {
  const key = resolveGacorAdKeyForProduct(product, new Set(Object.keys(signals)));
  return key ? signals[key] ?? null : null;
}

function staleOrEmptyGacorResponse(now: number, allowStaleFallback: boolean): GacorSignalsResponse {
  if (
    allowStaleFallback
    && cachedSuccess
    && now >= cachedSuccess.fetchedAt
    && now - cachedSuccess.fetchedAt <= STALE_FALLBACK_MAX_AGE_MS
  ) {
    return cachedSuccess.data;
  }
  return { available: false, asOfDate: null, totalSpendToday: 0, adParentSkus: [], signals: {} };
}

export async function fetchGacorRopSignals(options?: {
  bypassCache?: boolean;
  allowStaleFallback?: boolean;
  fetchImpl?: typeof fetch;
  now?: number;
  baseUrl?: string;
  token?: string;
}): Promise<GacorSignalsResponse> {
  const allowStaleFallback = options?.allowStaleFallback ?? true;
  const baseUrl = (options?.baseUrl ?? process.env.GACOR_BASE_URL)?.trim().replace(/\/+$/, "");
  const token = (options?.token ?? process.env.GACOR_ROP_SIGNALS_TOKEN)?.trim();

  if (!baseUrl || !token) {
    return { available: false, asOfDate: null, totalSpendToday: 0, adParentSkus: [], signals: {} };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const startNow = options?.now ?? Date.now();
  if (!options?.bypassCache && cachedSuccess && cachedSuccess.expiresAt > startNow) {
    return cachedSuccess.data;
  }

  const clearGen = cacheClearGeneration;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetchFn(`${baseUrl}/api/ads-reporting/rop-signals`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      console.warn(`Gacor ROP signals unavailable: HTTP ${response.status}`);
      return staleOrEmptyGacorResponse(options?.now ?? Date.now(), allowStaleFallback);
    }

    const payload = (await response.json()) as {
      asOfDate?: unknown;
      totalSpendToday?: unknown;
      adParentSkus?: unknown;
      signals?: unknown;
    };

    if (!payload || typeof payload.signals !== "object" || payload.signals === null || Array.isArray(payload.signals)) {
      return staleOrEmptyGacorResponse(options?.now ?? Date.now(), allowStaleFallback);
    }

    const signals = sanitizeGacorSignalsMap(payload.signals);
    const totalSpendToday =
      typeof payload.totalSpendToday === "number" && Number.isFinite(payload.totalSpendToday)
        ? payload.totalSpendToday
        : Object.values(signals).reduce((sum, s) => sum + (s.spendToday ?? 0), 0);

    const adParentSkuSet = new Set<string>(Object.keys(signals));
    if (Array.isArray(payload.adParentSkus)) {
      for (const raw of payload.adParentSkus) {
        if (typeof raw === "string") {
          const normalized = raw.trim().toUpperCase();
          if (normalized) adParentSkuSet.add(normalized);
        }
      }
    }

    const data: GacorSignalsResponse = {
      available: true,
      asOfDate: typeof payload.asOfDate === "string" ? payload.asOfDate : null,
      totalSpendToday,
      adParentSkus: [...adParentSkuSet].sort(),
      signals,
    };

    // Hanya cache respons sukses bila clearGacorSignalsCache() tidak dipanggil selama fetch
    if (clearGen === cacheClearGeneration) {
      const settledAt = options?.now ?? Date.now();
      if (!cachedSuccess || settledAt >= cachedSuccess.fetchedAt) {
        cachedSuccess = { fetchedAt: settledAt, expiresAt: settledAt + CACHE_TTL_MS, data };
      }
    }
    return data;
  } catch (error) {
    console.warn(
      "Gacor ROP signals fetch failed (fallback ke cache/NON_ADS):",
      error instanceof Error ? error.message : String(error),
    );
    return staleOrEmptyGacorResponse(options?.now ?? Date.now(), allowStaleFallback);
  } finally {
    clearTimeout(timeoutId);
  }
}
