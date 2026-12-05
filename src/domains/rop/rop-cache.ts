import {
  deleteR2JsonCache,
  deleteR2JsonCacheFromContext,
  readR2JsonCache,
  writeR2JsonCache,
  type R2ContextLike,
} from "@/lib/cloudflare/r2-json-cache";
import { getHppMap } from "@/lib/hpp";
import { calculateRopV4, type CalculateRopResponse } from "./calculate-rop";

export interface RopSnapshot {
  items: CalculateRopResponse["items"];
  hppMap: Record<string, number>;
  meta: CalculateRopResponse["meta"];
}

export const ROP_CACHE_TTL_MS = 300_000;
const ROP_R2_CACHE_KEY = "_stokin-cache/rop-snapshot-v2.json";

let cachedSnapshot: { data: RopSnapshot; expiresAt: number } | null = null;
let cacheGeneration = 0;

export function invalidateRopCache(r2Context?: R2ContextLike | null): void {
  cacheGeneration += 1;
  cachedSnapshot = null;
  if (r2Context !== undefined) {
    deleteR2JsonCacheFromContext(ROP_R2_CACHE_KEY, r2Context);
  } else {
    deleteR2JsonCache(ROP_R2_CACHE_KEY);
  }
}

export async function getCachedRopSnapshot(options?: {
  forceRefresh?: boolean;
}): Promise<RopSnapshot> {
  const forceRefresh = options?.forceRefresh ?? false;
  const now = Date.now();

  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return cachedSnapshot.data;
  }

  if (forceRefresh) {
    cacheGeneration += 1;
  }
  const gen = cacheGeneration;

  if (!forceRefresh) {
    const fromR2 = await readR2JsonCache<RopSnapshot>(ROP_R2_CACHE_KEY);
    if (fromR2) {
      if (gen === cacheGeneration) {
        cachedSnapshot = { data: fromR2, expiresAt: Date.now() + ROP_CACHE_TTL_MS };
      }
      return fromR2;
    }
  }

  // Jangan berbagi Promise I/O DB lintas request: di Cloudflare Workers, setiap request
  // memiliki klien pg yang terikat ke ExecutionContext masing-masing.
  const [ropResult, hppMap] = await Promise.all([
    calculateRopV4({ bypassGacorCache: forceRefresh }),
    getHppMap(),
  ]);

  const snapshot: RopSnapshot = {
    items: ropResult.items,
    hppMap,
    meta: ropResult.meta,
  };
  if (gen === cacheGeneration) {
    cachedSnapshot = { data: snapshot, expiresAt: Date.now() + ROP_CACHE_TTL_MS };
    writeR2JsonCache(ROP_R2_CACHE_KEY, snapshot, ROP_CACHE_TTL_MS);
  }
  return snapshot;
}

export function sanitizeRopForRole(
  snapshot: RopSnapshot,
  canReadCost: boolean,
): RopSnapshot {
  if (canReadCost) {
    return snapshot;
  }

  return {
    items: snapshot.items.map((item) => ({
      ...item,
      gacorSignal: null,
    })),
    hppMap: {},
    meta: {
      ...snapshot.meta,
      autoRestockSync: snapshot.meta.autoRestockSync
        ? { ...snapshot.meta.autoRestockSync, totalSpendToday: null }
        : null,
    },
  };
}
