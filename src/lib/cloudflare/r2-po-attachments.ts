import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { R2ContextLike } from "./r2-json-cache";
import type { R2ObjectBodyLike } from "./types";

export const PO_ATTACHMENT_R2_PREFIX = "_stokin-po-attachments/";

export interface R2BinaryBucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head?: (key: string) => Promise<{ httpMetadata?: { contentType?: string } } | null>;
  put(
    key: string,
    value: string | ArrayBuffer | Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export interface R2BinaryContextLike {
  env?: {
    NEXT_INC_CACHE_R2_BUCKET?: R2BinaryBucketLike;
  };
}

function defaultContext(): R2BinaryContextLike | null {
  if (typeof navigator === "undefined" || navigator.userAgent !== "Cloudflare-Workers") {
    return null;
  }
  try {
    return getCloudflareContext() as R2ContextLike as R2BinaryContextLike;
  } catch {
    return null;
  }
}

function getBucket(context: R2BinaryContextLike | null): R2BinaryBucketLike | null {
  const bucket = context?.env?.NEXT_INC_CACHE_R2_BUCKET;
  return bucket && typeof bucket.get === "function" && typeof bucket.put === "function" ? bucket : null;
}

export function r2PoAttachmentKey(objectPath: string): string {
  const normalized = objectPath.replace(/^\/+/, "");
  return `${PO_ATTACHMENT_R2_PREFIX}${normalized}`;
}

export async function putR2PoAttachment(
  objectPath: string,
  data: Uint8Array,
  contentType: string,
  context: R2BinaryContextLike | null = defaultContext(),
): Promise<boolean> {
  const bucket = getBucket(context);
  if (!bucket) return false;
  await bucket.put(r2PoAttachmentKey(objectPath), data, {
    httpMetadata: { contentType },
  });
  return true;
}

export async function hasR2PoAttachment(
  objectPath: string,
  context: R2BinaryContextLike | null = defaultContext(),
): Promise<boolean> {
  const bucket = getBucket(context);
  if (!bucket) return false;
  const key = r2PoAttachmentKey(objectPath);
  if (typeof bucket.head === "function") {
    return (await bucket.head(key)) !== null;
  }
  return (await bucket.get(key)) !== null;
}

export async function getR2PoAttachment(
  objectPath: string,
  context: R2BinaryContextLike | null = defaultContext(),
): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  const bucket = getBucket(context);
  if (!bucket) return null;
  const obj = await bucket.get(r2PoAttachmentKey(objectPath));
  if (!obj) return null;
  const body = typeof obj.arrayBuffer === "function"
    ? await obj.arrayBuffer()
    : new TextEncoder().encode(await obj.text()).buffer;
  return {
    body,
    contentType: obj.httpMetadata?.contentType ?? "application/octet-stream",
  };
}
