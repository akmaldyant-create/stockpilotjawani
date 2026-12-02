import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { R2BucketLike, WaitUntilCtx, WorkerEnv } from "./types";

interface CacheEnvelope<T> {
  data: T;
  expiresAt: number;
}

export interface R2ContextLike {
  env?: Pick<WorkerEnv, "NEXT_INC_CACHE_R2_BUCKET">;
  ctx?: WaitUntilCtx;
}

function defaultContext(): R2ContextLike | null {
  if (typeof navigator === "undefined" || navigator.userAgent !== "Cloudflare-Workers") {
    return null;
  }
  try {
    return getCloudflareContext() as R2ContextLike;
  } catch {
    return null;
  }
}

function getBucket(context: R2ContextLike | null): R2BucketLike | null {
  const bucket = context?.env?.NEXT_INC_CACHE_R2_BUCKET;
  return bucket && typeof bucket.get === "function" && typeof bucket.put === "function" ? bucket : null;
}

/** Baca entri JSON dari R2 bila masih berlaku. Selalu aman (null saat non-Workers/error). */
export async function readR2JsonCacheFromContext<T>(
  key: string,
  context: R2ContextLike | null,
  now: number = Date.now(),
): Promise<T | null> {
  const bucket = getBucket(context);
  if (!bucket) return null;
  try {
    const obj = await bucket.get(key);
    if (!obj) return null;
    const parsed = JSON.parse(await obj.text()) as Partial<CacheEnvelope<T>>;
    if (typeof parsed?.expiresAt !== "number" || parsed.expiresAt <= now) return null;
    if (!("data" in parsed)) return null;
    return parsed.data as T;
  } catch {
    return null;
  }
}

/** Tulis entri JSON ke R2 secara non-blocking melalui waitUntil. */
export function writeR2JsonCacheToContext<T>(
  key: string,
  data: T,
  ttlMs: number,
  context: R2ContextLike | null,
  now: number = Date.now(),
): void {
  const bucket = getBucket(context);
  if (!bucket) return;
  const payload = JSON.stringify({ data, expiresAt: now + ttlMs } satisfies CacheEnvelope<T>);
  const task = bucket
    .put(key, payload, { httpMetadata: { contentType: "application/json" } })
    .catch(() => undefined);
  if (context?.ctx && typeof context.ctx.waitUntil === "function") {
    context.ctx.waitUntil(task);
  }
}

/** Hapus entri cache R2 secara non-blocking melalui waitUntil. */
export function deleteR2JsonCacheFromContext(key: string, context: R2ContextLike | null): void {
  const bucket = getBucket(context);
  if (!bucket || typeof bucket.delete !== "function") return;
  const task = bucket.delete(key).catch(() => undefined);
  if (context?.ctx && typeof context.ctx.waitUntil === "function") {
    context.ctx.waitUntil(task);
  }
}

export function readR2JsonCache<T>(key: string): Promise<T | null> {
  return readR2JsonCacheFromContext<T>(key, defaultContext());
}

export function writeR2JsonCache<T>(key: string, data: T, ttlMs: number): void {
  writeR2JsonCacheToContext(key, data, ttlMs, defaultContext());
}

export function deleteR2JsonCache(key: string): void {
  deleteR2JsonCacheFromContext(key, defaultContext());
}
