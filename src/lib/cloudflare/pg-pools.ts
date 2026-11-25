import { Client, Pool } from "pg";

type EndFn = (cb?: (err?: Error) => void) => Promise<void> | void;

type ClientWithSocket = {
  connection?: { stream?: { destroy: () => void } };
  end: EndFn;
};

const endMark = Symbol.for("stockpilot.pg-end");

const state = globalThis as typeof globalThis & {
  __spPools?: Set<Pool>;
  __spDb?: unknown;
  __spInflight?: number;
};

function pools(): Set<Pool> {
  state.__spPools ??= new Set();
  return state.__spPools;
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

export function createTrackedPool(connectionString: string): Pool {
  patchClientEnd();
  const pool = new Pool({ connectionString, max: 5 });
  pools().add(pool);
  return pool;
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

/** Tutup pool yang sedang tidak dipakai request lain. Satu klien request tetap di-disconnect. */
export async function finishWorkerRequest(db: { $disconnect: () => Promise<unknown> }): Promise<void> {
  state.__spInflight = Math.max(0, (state.__spInflight ?? 1) - 1);
  if (state.__spInflight === 0) {
    const current = [...pools()];
    pools().clear();
    state.__spDb = undefined;
    await Promise.all(current.map(async (pool) => {
      try {
        await pool.end();
      } catch {
        // Pool sudah ditutup.
      }
    }));
  }
  try {
    await db.$disconnect();
  } catch {
    // Klien request ini sudah ikut ditutup, atau ini mock test.
  }
}
