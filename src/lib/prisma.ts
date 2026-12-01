import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { clientForRequest, currentExecutionContext, currentHyperdriveUrl, preparePgClient } from "@/lib/cloudflare/pg-pools";
import { withConnectionRetry } from "@/lib/prisma-retry";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/** Di atas ini, satu pesan pg di Workers bisa putus (sekitar 64 KB aman, 124 KB gagal). */
export const PRISMA_PARAMETER_WARN_AT = 1_000;

type SqlStatement = { sql: string; args?: readonly unknown[] };

type Guardable = {
  queryRaw: (query: SqlStatement) => Promise<unknown>;
  executeRaw: (query: SqlStatement) => Promise<unknown>;
  startTransaction?: (...args: never[]) => Promise<Guardable>;
};

/**
 * Hanya menghitung panjang `args` dan panjang SQL. Nilai parameter tidak dicatat.
 * Tidak menolak query — peringatan saja.
 */
export function warnIfParameterHeavy(statement: SqlStatement): void {
  const count = statement.args?.length ?? 0;
  if (count <= PRISMA_PARAMETER_WARN_AT) return;
  console.warn(
    `[prisma] pernyataan memakai ${count} parameter (ambang ${PRISMA_PARAMETER_WARN_AT}); panjang SQL ${statement.sql.length} byte`,
  );
}

/** Pasang penghitung di adapter dan transaksi yang dibukanya. Mengembalikan objek yang sama. */
export function attachParameterGuard<T extends Guardable>(target: T): T {
  const queryRaw = target.queryRaw.bind(target);
  const executeRaw = target.executeRaw.bind(target);
  target.queryRaw = ((query: SqlStatement) => {
    warnIfParameterHeavy(query);
    return queryRaw(query);
  }) as T["queryRaw"];
  target.executeRaw = ((query: SqlStatement) => {
    warnIfParameterHeavy(query);
    return executeRaw(query);
  }) as T["executeRaw"];
  if (target.startTransaction) {
    const startTransaction = target.startTransaction.bind(target);
    target.startTransaction = (async (...args: never[]) => {
      const transaction = await startTransaction(...args);
      return attachParameterGuard(transaction);
    }) as T["startTransaction"];
  }
  return target;
}

let localClient: PrismaClient | undefined;

/** Worker Cloudflare nanti: `dbContext.run(createDb(url), handler)`. */
export const dbContext = new AsyncLocalStorage<PrismaClient>();

function prismaLog(): ("query" | "error")[] {
  return process.env.NODE_ENV === "development" ? ["query"] : ["error"];
}

/** Retry koneksi yang sama untuk klien engine (Vercel) dan adapter (Workers). */
export function extendClient(client: PrismaClient): PrismaClient {
  return client.$extends({
    query: {
      $allOperations({ args, query }) {
        return withConnectionRetry(() => query(args));
      },
    },
  }) as unknown as PrismaClient;
}

function onCloudflareWorker(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

/**
 * Timeout transaksi interaktif hanya untuk klien Workers.
 * Terima transfer (H2) mengirim BEGIN, 2 query per baris, update header, lalu COMMIT.
 * 10 baris ≈ 24 round-trip. Setelah placement `aws:ap-southeast-1`, RTT Hyperdrive
 * ke DB di region yang sama dianggarkan 40 ms, jadi sekitar 1 detik. 8 detik menutup
 * ekor lambat. Default Prisma 5 detik sudah terlewati dari colo AS (≈ 200 ms × 24).
 * maxWait 3 detik hanya untuk koneksi baru sebelum BEGIN. Jalur Vercel tidak mengisi
 * opsi ini, jadi tetap 2 detik / 5 detik.
 * `beginScalevJob` juga transaksi interaktif lewat `prisma.$transaction` tanpa
 * timeout sendiri, jadi cron Scalev yang menunggu lock ikut batas ini.
 */
export const workersInteractiveTransaction = {
  maxWait: 3_000,
  timeout: 8_000,
} as const;

/**
 * Klien `pg` untuk Workers. Vercel tetap memakai engine lewat `datasourceUrl`.
 * `own` = workflow/cron yang menutup klien di `finally`-nya. Request HTTP
 * menyimpan klien di ctx request, bukan di globalThis.
 * Adapter butuh `pool.connect()` untuk transaksi interaktif, jadi koneksinya
 * satu (`max: 1`) dan ikut hidup klien ini saja.
 */
export function createAdapterDb(connectionString: string, own = false): PrismaClient {
  void own;
  preparePgClient();
  const factory = new PrismaPg(
    { connectionString, max: 1 },
    { disposeExternalPool: true },
  );
  return extendClient(new PrismaClient({
    adapter: {
      provider: factory.provider,
      adapterName: factory.adapterName,
      connect: async () => {
        const connected = await factory.connect();
        return attachParameterGuard(connected as unknown as Guardable) as unknown as typeof connected;
      },
    },
    log: prismaLog(),
    transactionOptions: {
      maxWait: workersInteractiveTransaction.maxWait,
      timeout: workersInteractiveTransaction.timeout,
    },
  }));
}

export function createDb(connectionString: string | undefined): PrismaClient {
  if ((onCloudflareWorker() || process.env.STOCKPILOT_RUNTIME === "cloudflare") && connectionString) {
    return createAdapterDb(connectionString);
  }
  return extendClient(new PrismaClient({
    log: prismaLog(),
    datasourceUrl: connectionString,
  }));
}

function singleton(): PrismaClient {
  // Worker dan server OpenNext adalah bundle terpisah. Klien HTTP Workers
  // menempel di ctx request yang sama, satu objek per request. Singleton
  // modul di bawah ini hanya jalur Vercel/Node.
  if (onCloudflareWorker() || process.env.STOCKPILOT_RUNTIME === "cloudflare") {
    const ctx = currentExecutionContext();
    if (!ctx) {
      throw new Error("Klien DB Workers hanya hidup di dalam request");
    }
    return clientForRequest(ctx, () => createDb(currentHyperdriveUrl() ?? process.env.DATABASE_URL));
  }
  if (localClient) return localClient;
  if (globalForPrisma.prisma) {
    localClient = globalForPrisma.prisma;
    return localClient;
  }
  localClient = createDb(process.env.DATABASE_URL);
  if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = localClient;
  return localClient;
}

/** Store ALS menang; kalau tidak ada, singleton lama (Vercel/Node). */
export function getDb(): PrismaClient {
  return dbContext.getStore() ?? singleton();
}

let prismaProxy: PrismaClient | null = null;

function clientReceiver(client: PrismaClient, receiver: unknown): object {
  // `prisma.x = …` mengirim proxy sebagai receiver. Setter harus jalan di client,
  // kalau tidak properti menempel di proxy kosong.
  if (receiver == null || receiver === prismaProxy) return client;
  return receiver as object;
}

export const prisma: PrismaClient = prismaProxy = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    const client = getDb();
    const value = Reflect.get(client, property, clientReceiver(client, receiver));
    return typeof value === "function" ? value.bind(client) : value;
  },
  set(_target, property, value, receiver) {
    const client = getDb();
    return Reflect.set(client, property, value, clientReceiver(client, receiver));
  },
  has(_target, property) {
    return Reflect.has(getDb(), property);
  },
  ownKeys() {
    return Reflect.ownKeys(getDb());
  },
  getOwnPropertyDescriptor(_target, property) {
    const descriptor = Reflect.getOwnPropertyDescriptor(getDb(), property);
    if (!descriptor) return undefined;
    // Target proxy adalah objek kosong. Deskriptor non-configurable melanggar invariant.
    return { ...descriptor, configurable: true };
  },
});
