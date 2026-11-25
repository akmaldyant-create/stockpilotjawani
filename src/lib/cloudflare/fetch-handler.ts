import type { PrismaClient } from "@prisma/client";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { beginWorkerRequest, finishWorkerRequest } from "@/lib/cloudflare/pg-pools";
import type { WaitUntilCtx } from "@/lib/cloudflare/types";
import { dbContext } from "@/lib/prisma";

type DbClient = Pick<PrismaClient, "$disconnect">;

/**
 * `getCloudflareContext().ctx` adalah ExecutionContext yang sama dengan argumen
 * `worker.fetch`, tetapi ALS-nya hanya hidup selama `generated.fetch`. Setelah
 * OpenNext kembali, ALS itu sudah ditutup, jadi kita memakai ctx pemanggil.
 */
function requestContext(fallback: WaitUntilCtx): WaitUntilCtx {
  try {
    const { ctx } = getCloudflareContext() as { ctx?: WaitUntilCtx };
    if (ctx && typeof ctx.waitUntil === "function") return ctx;
  } catch {
    // Di luar request Workers, atau ALS sudah ditutup.
  }
  return fallback;
}

/**
 * Stream dikembalikan apa adanya ke klien. Salinan lewat `pipeTo` selesai
 * setelah klien membaca habis, baru pool ditutup. Body yang dikembalikan
 * tidak dikunci.
 */
function watchResponse(response: Response): { response: Response; finished: Promise<void> } {
  if (!response.body) return { response, finished: Promise.resolve() };
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const finished = response.body.pipeTo(stream.writable).then(() => undefined, () => undefined);
  return {
    response: new Response(stream.readable, response),
    finished,
  };
}

export async function handleWorkerFetch<TEnv extends { HYPERDRIVE: { connectionString: string } }>(args: {
  request: Request;
  env: TEnv;
  ctx: WaitUntilCtx;
  openNext: (request: Request, env: TEnv, ctx: WaitUntilCtx) => Promise<Response>;
  openDb?: (connectionString: string) => DbClient;
}): Promise<Response> {
  process.env.DATABASE_URL = args.env.HYPERDRIVE.connectionString;
  process.env.STOCKPILOT_RUNTIME = "cloudflare";
  // Jangan menaruh PrismaClient buatan bundle worker ke globalThis. Bundle
  // server punya salinan Prisma sendiri; Prisma.sql hanya tersambung kalau
  // klien dibuat di bundle yang sama. Server menyimpan kliennya di globalThis.
  // Klien di sini hanya untuk ALS saat pemanggil mengisi openDb (tes).
  const db = args.openDb?.(args.env.HYPERDRIVE.connectionString);
  beginWorkerRequest();
  try {
    const response = db
      ? await dbContext.run(db as PrismaClient, () => args.openNext(args.request, args.env, args.ctx))
      : await args.openNext(args.request, args.env, args.ctx);
    const watched = watchResponse(response);
    requestContext(args.ctx).waitUntil((async () => {
      try {
        await watched.finished;
      } finally {
        await finishWorkerRequest(db);
      }
    })());
    return watched.response;
  } catch (error) {
    await finishWorkerRequest(db);
    throw error;
  }
}
