import {
  deleteR2JsonCache,
  deleteR2JsonCacheFromContext,
  readR2JsonCache,
  writeR2JsonCache,
  type R2ContextLike,
} from "@/lib/cloudflare/r2-json-cache";
import { loadInventoryHealth } from "./load-inventory-health";
import type { HealthRangeDays, InventoryHealthResponse } from "./types";

export const INVENTORY_HEALTH_CACHE_TTL_MS = 600_000;
const CACHE_KEY_PREFIX = "_stokin-cache/inventory-health-v1";
const STANDARD_RANGES: readonly HealthRangeDays[] = [14, 30, 60, 90];

const memoryCache = new Map<string, { data: InventoryHealthResponse; expiresAt: number }>();
let cacheGeneration = 0;

function cacheKey(rangeDays: HealthRangeDays, warehouseId?: string | null): string {
  const wh = warehouseId && warehouseId !== "all" ? warehouseId : "all";
  return `${CACHE_KEY_PREFIX}-${rangeDays}-${wh}.json`;
}

export function invalidateInventoryHealthCache(r2Context?: R2ContextLike | null): void {
  cacheGeneration += 1;
  memoryCache.clear();
  for (const range of STANDARD_RANGES) {
    const key = cacheKey(range, "all");
    if (r2Context !== undefined) {
      deleteR2JsonCacheFromContext(key, r2Context);
    } else {
      deleteR2JsonCache(key);
    }
  }
}

export async function getCachedInventoryHealth(options: {
  rangeDays: HealthRangeDays;
  warehouseId?: string | null;
  forceRefresh?: boolean;
}): Promise<InventoryHealthResponse> {
  const forceRefresh = options.forceRefresh ?? false;
  const key = cacheKey(options.rangeDays, options.warehouseId);
  const now = Date.now();

  if (!forceRefresh) {
    const mem = memoryCache.get(key);
    if (mem && mem.expiresAt > now) {
      return mem.data;
    }
  }

  if (forceRefresh) {
    cacheGeneration += 1;
  }
  const gen = cacheGeneration;

  if (!forceRefresh) {
    const fromR2 = await readR2JsonCache<InventoryHealthResponse>(key);
    if (fromR2) {
      if (gen === cacheGeneration) {
        memoryCache.set(key, { data: fromR2, expiresAt: Date.now() + INVENTORY_HEALTH_CACHE_TTL_MS });
      }
      return fromR2;
    }
  }

  const data = await loadInventoryHealth({
    rangeDays: options.rangeDays,
    warehouseId: options.warehouseId,
    forceRefresh,
  });

  if (gen === cacheGeneration) {
    memoryCache.set(key, { data, expiresAt: Date.now() + INVENTORY_HEALTH_CACHE_TTL_MS });
    writeR2JsonCache(key, data, INVENTORY_HEALTH_CACHE_TTL_MS);
  }
  return data;
}
