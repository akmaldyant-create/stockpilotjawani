/**
 * Sementara, dihapus sebelum S6.
 * Hanya hidup kalau `env.SP_TIMING === "1"` (var itu hanya di `env.preview`).
 * Production dan Vercel tidak memakai var ini, jadi perilaku mereka tidak berubah.
 * Header hanya berisi durasi. Jangan menaruh URL, path, atau secret.
 */

export type TimingMarks = {
  tagMs: number;
  r2Ms: number;
};

const TIMED_TAG_METHODS = new Set([
  "getTagData",
  "writeTags",
  "getLastRevalidated",
  "hasBeenRevalidated",
  "getRevalidationTimes",
]);

export function previewTimingEnabled(env: object): boolean {
  return (env as { SP_TIMING?: unknown }).SP_TIMING === "1";
}

export function emptyMarks(): TimingMarks {
  return { tagMs: 0, r2Ms: 0 };
}

export function instrumentEnv<T extends object>(env: T, marks: TimingMarks): T {
  const r2 = wrapR2((env as { NEXT_INC_CACHE_R2_BUCKET?: unknown }).NEXT_INC_CACHE_R2_BUCKET, marks);
  const tag = wrapTagNamespace(
    (env as { NEXT_TAG_CACHE_DO_SHARDED?: unknown }).NEXT_TAG_CACHE_DO_SHARDED,
    marks,
  );
  return new Proxy(env, {
    get(target, prop, receiver) {
      if (prop === "NEXT_INC_CACHE_R2_BUCKET") return r2;
      if (prop === "NEXT_TAG_CACHE_DO_SHARDED") return tag;
      return Reflect.get(target, prop, receiver);
    },
  });
}

export function applyServerTiming(response: Response, marks: TimingMarks, totalMs: number): void {
  const renderMs = Math.max(0, totalMs - marks.tagMs - marks.r2Ms);
  const value = [
    `tag;dur=${formatMs(marks.tagMs)}`,
    `r2;dur=${formatMs(marks.r2Ms)}`,
    `render;dur=${formatMs(renderMs)}`,
    `total;dur=${formatMs(totalMs)}`,
  ].join(", ");
  try {
    response.headers.append("Server-Timing", value);
  } catch {
    // Pengukur sementara tidak boleh menggagalkan response.
  }
}

function formatMs(ms: number): string {
  return ms.toFixed(1);
}

async function measure<T>(marks: TimingMarks, key: keyof TimingMarks, run: () => T | Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    return await run();
  } finally {
    marks[key] += performance.now() - started;
  }
}

function wrapR2(bucket: unknown, marks: TimingMarks): unknown {
  if (!bucket || typeof bucket !== "object") return bucket;
  const target = bucket as { get?: (...args: unknown[]) => unknown };
  if (typeof target.get !== "function") return bucket;
  return new Proxy(target, {
    get(current, prop, receiver) {
      if (prop === "get") {
        return (...args: unknown[]) => measure(marks, "r2Ms", () => current.get!(...args));
      }
      const value = Reflect.get(current, prop, receiver);
      return typeof value === "function" ? value.bind(current) : value;
    },
  });
}

function wrapTagNamespace(namespace: unknown, marks: TimingMarks): unknown {
  if (!namespace || typeof namespace !== "object") return namespace;
  const target = namespace as { get?: (...args: unknown[]) => unknown };
  if (typeof target.get !== "function") return namespace;
  return new Proxy(target, {
    get(current, prop, receiver) {
      if (prop === "get") {
        return (...args: unknown[]) => wrapTagStub(current.get!(...args), marks);
      }
      const value = Reflect.get(current, prop, receiver);
      return typeof value === "function" ? value.bind(current) : value;
    },
  });
}

function wrapTagStub(stub: unknown, marks: TimingMarks): unknown {
  if (!stub || typeof stub !== "object") return stub;
  const target = stub as Record<string, unknown>;
  return new Proxy(target, {
    get(current, prop, receiver) {
      const value = Reflect.get(current, prop, receiver);
      if (typeof prop !== "string" || typeof value !== "function") return value;
      if (!TIMED_TAG_METHODS.has(prop)) return value.bind(current);
      return (...args: unknown[]) => measure(marks, "tagMs", () => (current[prop] as (...a: unknown[]) => unknown)(...args));
    },
  });
}
