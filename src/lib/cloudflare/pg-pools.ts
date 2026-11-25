import { Client, Pool } from "pg";

type EndFn = (cb?: (err?: Error) => void) => Promise<void> | void;

type ClientWithSocket = {
  connection?: { stream?: { destroy: () => void } };
  end: EndFn;
};

const endMark = Symbol.for("stockpilot.pg-end");

const state = globalThis as typeof globalThis & {
  __spDb?: unknown;
  __spInflight?: number;
  __spHttpPools?: Set<Pool>;
};

function httpPools(): Set<Pool> {
  state.__spHttpPools ??= new Set();
  return state.__spHttpPools;
}

/**
 * `client.end()` di workerd menunggu event `close` yang tidak pernah datang
 * setelah `stream.end()`. `destroy()` memicu `close`, jadi pool selesai.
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

/** `own` = pool workflow/cron. Itu tidak masuk daftar HTTP, dan ditutup pemanggilnya. */
export function createTrackedPool(connectionString: string, own = false): Pool {
  patchClientEnd();
  const pool = new Pool({ connectionString, max: 5 });
  if (!own) httpPools().add(pool);
  return pool;
}

export async function releaseHttpPools(): Promise<void> {
  const current = [...httpPools()];
  httpPools().clear();
  state.__spDb = undefined;
  await Promise.all(current.map(async (pool) => {
    try {
      await pool.end();
    } catch {
      // Pool sudah ditutup.
    }
  }));
}

export function cloudflareDb(): unknown {
  return state.__spDb;
}

export function rememberCloudflareDb(db: unknown): void {
  state.__spDb = db;
}

export function beginWorkerRequest(): void {
  state.__spInflight = (state.__spInflight ?? 0) + 1;
}

/**
 * Setelah request HTTP terakhir selesai, tutup pool halaman saja.
 * Pool workflow/cron tidak ada di daftar itu.
 */
export async function finishWorkerRequest(requestDb?: { $disconnect: () => Promise<unknown> }): Promise<void> {
  state.__spInflight = Math.max(0, (state.__spInflight ?? 1) - 1);
  if (state.__spInflight !== 0) return;
  await releaseHttpPools();
  if (!requestDb) return;
  try {
    await requestDb.$disconnect();
  } catch {
    // Klien sudah ditutup, atau ini mock test.
  }
}
