import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient() {
  return new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query"] : ["error"],
    datasourceUrl: process.env.DATABASE_URL,
  }).$extends({
    query: {
      async $allOperations({ args, query }) {
        const maxRetries = 3;
        let lastError: unknown;
        for (let i = 0; i < maxRetries; i++) {
          try {
            return await query(args);
          } catch (error: unknown) {
            lastError = error;
            const msg = error instanceof Error ? error.message : "";
            // Retry on connection errors
            if (msg.includes("connect") || msg.includes("ECONNREFUSED") || msg.includes("timeout") || msg.includes("pool")) {
              await new Promise((r) => setTimeout(r, 500 * (i + 1)));
              continue;
            }
            throw error;
          }
        }
        throw lastError;
      },
    },
  }) as unknown as PrismaClient;
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
