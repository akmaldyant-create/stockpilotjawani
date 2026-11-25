import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { extendClient } from "@/lib/prisma";

/**
 * Klien Prisma lewat `pg` + Hyperdrive. Satu koneksi per permintaan atau step,
 * ditutup pemanggil. Jalur Vercel tetap `createDb` (datasourceUrl).
 * `driverAdapters` sudah GA sejak Prisma 6.16, jadi schema tidak memakai preview feature.
 */
export function createAdapterDb(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString, max: 1 });
  return extendClient(new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["query"] : ["error"],
  }));
}
