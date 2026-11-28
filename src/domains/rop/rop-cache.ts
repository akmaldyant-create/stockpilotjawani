import { calculateRopV4, type CalculateRopResponse } from "./calculate-rop";
import { getHppMap } from "@/lib/hpp";

export interface RopSnapshot {
  items: CalculateRopResponse["items"];
  hppMap: Record<string, number>;
  meta: CalculateRopResponse["meta"];
}

const CACHE_TTL_MS = 60_000;

let cachedSnapshot: { data: RopSnapshot; expiresAt: number } | null = null;
let inflightPromise: Promise<RopSnapshot> | null = null;
let cacheGeneration = 0;

export function invalidateRopCache(): void {
  cacheGeneration += 1;
  cachedSnapshot = null;
  inflightPromise = null;
}

export async function getCachedRopSnapshot(options?: {
  forceRefresh?: boolean;
}): Promise<RopSnapshot> {
  const forceRefresh = options?.forceRefresh ?? false;
  const now = Date.now();

  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return cachedSnapshot.data;
  }

  if (!forceRefresh && inflightPromise) {
    return inflightPromise;
  }

  const gen = cacheGeneration;
  const promise = Promise.all([
    calculateRopV4({ bypassGacorCache: forceRefresh }),
    getHppMap(),
  ])
    .then(([ropResult, hppMap]): RopSnapshot => {
      const snapshot: RopSnapshot = {
        items: ropResult.items,
        hppMap,
        meta: ropResult.meta,
      };
      if (gen === cacheGeneration) {
        cachedSnapshot = { data: snapshot, expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return snapshot;
    })
    .finally(() => {
      if (inflightPromise === promise) {
        inflightPromise = null;
      }
    });

  inflightPromise = promise;
  return promise;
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
    meta: snapshot.meta,
  };
}
