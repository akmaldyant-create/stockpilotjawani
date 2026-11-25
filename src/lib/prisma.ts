import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { cloudflareDb, createTrackedPool, rememberCloudflareDb } from "@/lib/cloudflare/pg-pools";
import { withConnectionRetry } from "@/lib/prisma-retry";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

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
 * Klien `pg` untuk Workers. Vercel tetap memakai engine lewat `datasourceUrl`.
 * `own` menutup pool lewat `$disconnect` dan tidak memasukkannya ke daftar HTTP.
 */
export function createAdapterDb(connectionString: string, own = false): PrismaClient {
  const adapter = new PrismaPg(createTrackedPool(connectionString, own), {
    disposeExternalPool: own,
  });
  return extendClient(new PrismaClient({
    adapter,
    log: prismaLog(),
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
  // Worker dan server OpenNext adalah bundle terpisah. Cache klien Workers
  // ada di globalThis supaya keduanya memakai objek yang sama, dan supaya
  // dilepas setelah response tanpa menyentuh singleton Vercel.
  if (onCloudflareWorker() || process.env.STOCKPILOT_RUNTIME === "cloudflare") {
    const cached = cloudflareDb();
    if (cached) return cached as PrismaClient;
    const created = createDb(process.env.DATABASE_URL);
    rememberCloudflareDb(created);
    return created;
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
