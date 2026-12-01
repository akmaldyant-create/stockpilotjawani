import { Client } from "pg";

type EndFn = (cb?: (err?: Error) => void) => Promise<void> | void;

type ClientWithSocket = {
  connection?: { stream?: { destroy: () => void } };
  end: EndFn;
};

const endMark = Symbol.for("stockpilot.pg-end");

/**
 * `client.end()` di workerd menunggu event `close` yang tidak pernah datang
 * setelah `stream.end()`. `destroy()` memicu `close`, jadi koneksi selesai.
 * Patch ini per-prototype: bundle worker dan bundle server masing-masing
 * punya kelas `Client` sendiri.
 */
function patchClientEnd(): void {
  const proto = Client.prototype as ClientWithSocket & Record<symbol, boolean>;
  if (proto[endMark]) return;
  proto[endMark] = true;
  const original = proto.end;
  proto.end = function patchedEnd(this: ClientWithSocket, cb?: (err?: Error) => void) {
    const result = original.call(this, cb);
    try {
      this.connection?.stream?.destroy();
    } catch {
      // Socket sudah tertutup.
    }
    return result;
  };
}

/** Dipanggil sebelum adapter membuka koneksi, supaya `end()` selesai di workerd. */
export function preparePgClient(): void {
  patchClientEnd();
}

const cloudflareContext = Symbol.for("__cloudflare-context__");
const requestDbKey = Symbol.for("stockpilot.request-db");

type ReleasableDb = { $disconnect: () => Promise<unknown> };

type CfHolder = { ctx?: object; env?: { HYPERDRIVE?: { connectionString?: string } } };

/**
 * Konteks request OpenNext. Symbol ini getter AsyncLocalStorage per request,
 * bukan slot yang ditimpa request lain. Klien menempel di `ctx` request itu.
 */
export function currentExecutionContext(): object | undefined {
  const holder = (globalThis as Record<symbol, CfHolder | undefined>)[cloudflareContext];
  const ctx = holder?.ctx;
  if (!ctx || typeof ctx !== "object") return undefined;
  return ctx;
}

/**
 * URL Hyperdrive dari konteks Cloudflare request aktif. OpenNext `populateProcessEnv`
 * menyalin secret `DATABASE_URL` dari `env` ke `process.env` saat isolate dingin,
 * sehingga pembacaan dari konteks ini menjamin request HTTP tetap memakai Hyperdrive.
 */
export function currentHyperdriveUrl(): string | undefined {
  const holder = (globalThis as Record<symbol, CfHolder | undefined>)[cloudflareContext];
  const url = holder?.env?.HYPERDRIVE?.connectionString;
  return typeof url === "string" && url.length > 0 ? url : undefined;
}

export function peekRequestDb<T>(ctx: object): T | undefined {
  return (ctx as Record<symbol, T | undefined>)[requestDbKey];
}

export function adoptRequestDb<T extends ReleasableDb>(ctx: object, db: T): T {
  (ctx as Record<symbol, ReleasableDb>)[requestDbKey] = db;
  return db;
}

/** Satu klien untuk `ctx` ini. Request lain mendapat objek lain. */
export function clientForRequest<T extends ReleasableDb>(ctx: object, create: () => T): T {
  const existing = peekRequestDb<T>(ctx);
  if (existing) return existing;
  return adoptRequestDb(ctx, create());
}

/**
 * Menutup klien yang sekarang ada di slot. Panggil lagi kalau request
 * membuat klien baru setelah abort. Slot hanya dikosongkan kalau masih
 * menunjuk klien yang sama.
 */
export async function releaseRequestDb(ctx: object): Promise<void> {
  const box = ctx as Record<symbol, ReleasableDb | undefined>;
  const db = box[requestDbKey];
  if (!db) return;
  if (box[requestDbKey] === db) delete box[requestDbKey];
  try {
    await db.$disconnect();
  } catch {
    // Klien sudah ditutup.
  }
}
