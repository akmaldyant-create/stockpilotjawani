import { Client } from "pg";
import { currentHyperdriveUrl, preparePgClient } from "@/lib/cloudflare/pg-pools";
import { withConnectionRetry } from "@/lib/prisma-retry";

type DirectPgClient = {
  connect(): Promise<void>;
  query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
  end(cb?: (err?: Error) => void): Promise<void>;
};

const PgClientCtor = Client as unknown as new (config: { connectionString: string }) => DirectPgClient;

export interface DirectPgOptions {
  skip?: boolean;
}

/** True saat berjalan di runtime Cloudflare Workers (atau mode simulasinya). */
export function isCloudflareWorkersRuntime(): boolean {
  return (
    (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers")
    || process.env.STOCKPILOT_RUNTIME === "cloudflare"
  );
}

/**
 * Jalankan query baca ringan langsung memakai `pg.Client` lewat Hyperdrive tanpa
 * menyalakan engine WASM `PrismaClient`. Mengembalikan `null` bila di luar Workers,
 * `skip` aktif (mis. tes `dbContext`), atau URL Hyperdrive tidak tersedia.
 */
export async function queryDirectPg<T = Record<string, unknown>>(
  sql: string,
  params: readonly unknown[] = [],
  options: DirectPgOptions = {},
): Promise<T[] | null> {
  if (options.skip || !isCloudflareWorkersRuntime()) return null;
  const connectionString = currentHyperdriveUrl();
  if (!connectionString) return null;

  preparePgClient();
  return withConnectionRetry(async () => {
    const client = new PgClientCtor({ connectionString });
    try {
      await client.connect();
      const res = await client.query<T>(sql, params.length > 0 ? [...params] : undefined);
      return res.rows;
    } finally {
      await client.end().catch(() => undefined);
    }
  });
}
