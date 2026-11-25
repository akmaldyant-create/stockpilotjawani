import type { PrismaClient } from "@prisma/client";
import { createAdapterDb } from "@/lib/cloudflare/db";
import type { WaitUntilCtx } from "@/lib/cloudflare/types";
import { dbContext } from "@/lib/prisma";

type DbClient = Pick<PrismaClient, "$disconnect">;

export async function handleWorkerFetch<TEnv extends { HYPERDRIVE: { connectionString: string } }>(args: {
  request: Request;
  env: TEnv;
  ctx: WaitUntilCtx;
  openNext: (request: Request, env: TEnv, ctx: WaitUntilCtx) => Promise<Response>;
  openDb?: (connectionString: string) => DbClient;
}): Promise<Response> {
  const openDb = args.openDb ?? createAdapterDb;
  const db = openDb(args.env.HYPERDRIVE.connectionString);
  try {
    return await dbContext.run(db as PrismaClient, () => args.openNext(args.request, args.env, args.ctx));
  } finally {
    args.ctx.waitUntil(db.$disconnect());
  }
}
