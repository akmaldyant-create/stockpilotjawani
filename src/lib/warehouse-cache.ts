export interface ActiveWarehouseRecord {
  id: string;
  name: string;
  city: string;
  address: string | null;
  isActive: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export const WAREHOUSE_CACHE_TTL_MS = 60_000;

let cachedWarehouses: { data: ActiveWarehouseRecord[]; expiresAt: number } | null = null;

export function getCachedActiveWarehouses(now: number = Date.now()): ActiveWarehouseRecord[] | null {
  if (!cachedWarehouses || cachedWarehouses.expiresAt <= now) {
    cachedWarehouses = null;
    return null;
  }
  return cachedWarehouses.data;
}

export function setCachedActiveWarehouses(
  data: ActiveWarehouseRecord[],
  ttlMs: number = WAREHOUSE_CACHE_TTL_MS,
  now: number = Date.now(),
): void {
  cachedWarehouses = { data, expiresAt: now + ttlMs };
}

export function invalidateWarehouseCache(): void {
  cachedWarehouses = null;
}
