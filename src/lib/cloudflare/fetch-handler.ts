import type { PrismaClient } from "@prisma/client";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { adoptRequestDb, releaseRequestDb } from "@/lib/cloudflare/pg-pools";
import { applyServerTiming, emptyMarks, instrumentEnv, previewTimingEnabled } from "@/lib/cloudflare/request-timing";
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
 * Stream dikembalikan apa adanya ke klien. `pipeTo` selesai saat body habis.
 * Abort atau `cancel` menyelesaikan janji yang sama, supaya klien tetap ditutup
 * kalau pembaca berhenti di tengah.
 */
function watchResponse(response: Response, request: Request): { response: Response; finished: Promise<void> } {
  if (!response.body) return { response, finished: Promise.resolve() };
  let settled = false;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  const settle = () => {
    if (settled) return;
    settled = true;
    resolveFinished();
  };

  const source = response.body;
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  source.pipeTo(stream.writable).then(settle, () => {
    settle();
  });

  const abort = () => {
    settle();
    source.cancel(request.signal.reason).catch(() => undefined);
  };
  if (request.signal.aborted) abort();
  else request.signal.addEventListener("abort", abort, { once: true });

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
  // Jangan membuat PrismaClient di bundle worker untuk request HTTP. Bundle
  // server punya salinan Prisma sendiri. Server menaruh kliennya di ctx request
  // pada pemakaian pertama. `openDb` hanya untuk tes di bundle yang sama.
  const db = args.openDb?.(args.env.HYPERDRIVE.connectionString);
  if (db) adoptRequestDb(args.ctx, db);

  const release = () => releaseRequestDb(args.ctx);

  const onAbort = () => {
    requestContext(args.ctx).waitUntil(release());
  };
  if (args.request.signal.aborted) onAbort();
  else args.request.signal.addEventListener("abort", onAbort, { once: true });

  // Sementara, dihapus sebelum S6. Tanpa SP_TIMING env asli diteruskan apa adanya.
  const timed = previewTimingEnabled(args.env);
  const marks = timed ? emptyMarks() : null;
  const env = marks ? instrumentEnv(args.env, marks) : args.env;

  try {
    const started = marks ? performance.now() : 0;
    const response = db
      ? await dbContext.run(db as PrismaClient, () => args.openNext(args.request, env, args.ctx))
      : await args.openNext(args.request, env, args.ctx);
    const watched = watchResponse(response, args.request);
    if (marks) applyServerTiming(watched.response, marks, performance.now() - started);
    requestContext(args.ctx).waitUntil((async () => {
      try {
        await watched.finished;
      } finally {
        await release();
      }
    })());
    return watched.response;
  } catch (error) {
    await release();
    throw error;
  }
}
