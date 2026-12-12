import type { PrismaClient } from "@prisma/client";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { configureBosbotHqRuntime, type HqServiceBinding } from "@/lib/bosbot-hq-client";
import { adoptRequestDb, releaseRequestDb } from "@/lib/cloudflare/pg-pools";
import type { WaitUntilCtx } from "@/lib/cloudflare/types";
import { dbContext } from "@/lib/prisma";

type DbClient = Pick<PrismaClient, "$disconnect">;

const SCANNER_PATH_RE =
  /(?:^|\/)\.(?:env|git|aws|htaccess|htpasswd)(?:$|[./])|\.(?:php|asp|aspx|jsp|cgi)$|^\/(?:wp-admin|wp-login|wp-includes|xmlrpc\.php)/i;

/** Tolak probe scanner umum di pinggir worker sebelum membangunkan bundle OpenNext. */
export function isScannerProbePath(pathname: string): boolean {
  return SCANNER_PATH_RE.test(pathname);
}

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

function withWorkerSecurityHeaders(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("X-Frame-Options")) {
    headers.set("X-Frame-Options", "DENY");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "same-origin");
  }
  if (!headers.has("Permissions-Policy")) {
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  }
  if (new URL(request.url).protocol === "https:" && !headers.has("Strict-Transport-Security")) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function handleWorkerFetch<TEnv extends {
  HYPERDRIVE: { connectionString: string };
  BOSBOT_HQ?: HqServiceBinding;
  BOSBOT_HQ_PUBLIC_URL?: string;
  BOSBOT_SSO_SECRET?: string;
}>(args: {
  request: Request;
  env: TEnv;
  ctx: WaitUntilCtx;
  openNext: (request: Request, env: TEnv, ctx: WaitUntilCtx) => Promise<Response>;
  openDb?: (connectionString: string) => DbClient;
}): Promise<Response> {
  const requestPath = new URL(args.request.url).pathname;
  if (isScannerProbePath(requestPath)) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Cache-Control": "public, max-age=3600" },
    });
  }

  process.env.DATABASE_URL = args.env.HYPERDRIVE.connectionString;
  process.env.STOCKPILOT_RUNTIME = "cloudflare";
  configureBosbotHqRuntime({
    service: args.env.BOSBOT_HQ ?? null,
    publicUrl: args.env.BOSBOT_HQ_PUBLIC_URL ?? null,
    ssoSecret: args.env.BOSBOT_SSO_SECRET ?? null,
  });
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

  try {
    const response = db
      ? await dbContext.run(db as PrismaClient, () => args.openNext(args.request, args.env, args.ctx))
      : await args.openNext(args.request, args.env, args.ctx);
    const watched = watchResponse(withWorkerSecurityHeaders(response, args.request), args.request);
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
