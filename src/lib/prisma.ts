import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaClient } from "@prisma/client";
import { withConnectionRetry } from "@/lib/prisma-retry";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

let localClient: PrismaClient | undefined;

/** Worker Cloudflare nanti: `dbContext.run(createDb(url), handler)`. */
export const dbContext = new AsyncLocalStorage<PrismaClient>();

export function createDb(connectionString: string | undefined): PrismaClient {
  return new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query"] : ["error"],
    datasourceUrl: connectionString,
  }).$extends({
    query: {
      $allOperations({ args, query }) {
        return withConnectionRetry(() => query(args));
      },
    },
  }) as unknown as PrismaClient;
}

function singleton(): PrismaClient {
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

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = getDb();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
  set(_target, property, value) {
    return Reflect.set(getDb(), property, value);
  },
});
