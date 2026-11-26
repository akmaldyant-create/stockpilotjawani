import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { handleWorkerFetch } from "@/lib/cloudflare/fetch-handler";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function parseJsonc(text: string): unknown {
  const withoutBlock = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const withoutLine = withoutBlock.split("\n").map((line) => {
    const masked = line.replace(/"(?:\\.|[^"\\])*"/g, (token) => " ".repeat(token.length));
    const mark = masked.indexOf("//");
    return mark === -1 ? line : line.slice(0, mark);
  }).join("\n");
  return JSON.parse(withoutLine);
}

type DoConfig = {
  durable_objects: { bindings: { name: string; class_name: string }[] };
  migrations: { tag: string; new_sqlite_classes?: string[]; deleted_classes?: string[] }[];
  vars?: Record<string, string>;
};

const MAIN_DO = {
  bindings: [
    { name: "NEXT_CACHE_DO_QUEUE", class_name: "DOQueueHandler" },
    { name: "NEXT_TAG_CACHE_DO_SHARDED", class_name: "DOShardedTagCache" },
  ],
  migrations: [
    { tag: "v1", new_sqlite_classes: ["DOQueueHandler", "DOShardedTagCache"] },
  ],
};

function doSlice(node: DoConfig) {
  return {
    bindings: node.durable_objects.bindings,
    migrations: node.migrations,
  };
}

test("DO top-level dan production sama dengan main, preview saja yang baru", () => {
  const wrangler = parseJsonc(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8")) as DoConfig & {
    env: { preview: DoConfig; production: DoConfig };
  };
  assert.deepEqual(doSlice(wrangler), MAIN_DO);
  assert.deepEqual(doSlice(wrangler.env.production), MAIN_DO);
  assert.equal(wrangler.vars?.SP_TIMING, undefined);
  assert.equal(wrangler.env.production.vars?.SP_TIMING, undefined);
  assert.equal(wrangler.vars?.NEXTAUTH_URL, "https://stockpilot.my.id");
  assert.equal(wrangler.env.production.vars?.NEXTAUTH_URL, "https://stockpilot.my.id");
  assert.equal(
    wrangler.env.preview.vars?.NEXTAUTH_URL,
    "https://stockpilot-preview.jawanimendunia.workers.dev",
  );
  assert.equal(JSON.stringify(wrangler.migrations).includes("deleted_classes"), false);
  assert.equal(JSON.stringify(wrangler.env.production.migrations).includes("deleted_classes"), false);

  const preview = wrangler.env.preview;
  assert.deepEqual(preview.durable_objects.bindings, [
    { name: "NEXT_CACHE_DO_QUEUE", class_name: "DOQueueHandler" },
    { name: "NEXT_TAG_CACHE_DO_SHARDED", class_name: "DOShardedTagCacheApac" },
  ]);
  assert.deepEqual(preview.migrations[0], MAIN_DO.migrations[0]);
  assert.deepEqual(preview.migrations[1], {
    tag: "v2",
    new_sqlite_classes: ["DOShardedTagCacheApac"],
  });
  assert.equal(preview.migrations.some((row) => row.deleted_classes), false);
  assert.equal(preview.vars?.SP_TIMING, "1");
});

function baseEnv() {
  return {
    HYPERDRIVE: { connectionString: "postgresql://placeholder:placeholder@127.0.0.1:5432/stockpilot" },
  };
}

test("timing mati tanpa SP_TIMING dan tidak menambah header", async () => {
  const env = baseEnv();
  let seen: unknown = null;
  const response = await handleWorkerFetch({
    request: new Request("https://stockpilot.test/login"),
    env,
    ctx: { waitUntil() { /* tutup */ } },
    openNext: async (_request, nextEnv) => {
      seen = nextEnv;
      const bucket = (nextEnv as { NEXT_INC_CACHE_R2_BUCKET?: { get: (key: string) => Promise<unknown> } })
        .NEXT_INC_CACHE_R2_BUCKET;
      if (bucket) await bucket.get("incremental-cache/login");
      return new Response("login");
    },
  });
  assert.equal(seen, env);
  assert.equal(response.headers.get("Server-Timing"), null);
  assert.equal(await response.text(), "login");
});

test("SP_TIMING=1 di production dan top-level tidak menulis Server-Timing", async () => {
  const wrangler = parseJsonc(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8")) as {
    vars: Record<string, string>;
    env: { production: { vars: Record<string, string> } };
  };
  const secret = "rahasia-uji";
  const mengantar = `https://api-public.mengantar.com/v1/orders?key=${secret}`;
  const logs: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const original = Object.fromEntries(methods.map((name) => [name, console[name]])) as Record<typeof methods[number], (...args: unknown[]) => void>;
  for (const name of methods) {
    console[name] = (...args: unknown[]) => {
      logs.push(args.map((item) => String(item)).join(" "));
    };
  }
  try {
    for (const vars of [wrangler.vars, wrangler.env.production.vars]) {
      const env = {
        ...vars,
        HYPERDRIVE: { connectionString: `postgresql://placeholder:${secret}@127.0.0.1:5432/stockpilot` },
        SP_TIMING: "1",
        NEXT_INC_CACHE_R2_BUCKET: {
          async get(_key: string) {
            return null;
          },
        },
      };
      let seen: unknown = null;
      const response = await handleWorkerFetch({
        request: new Request(mengantar),
        env,
        ctx: { waitUntil() { /* tutup */ } },
        openNext: async (_request, nextEnv) => {
          seen = nextEnv;
          await (nextEnv as typeof env).NEXT_INC_CACHE_R2_BUCKET.get("incremental-cache/login");
          return new Response("login");
        },
      });
      assert.equal(seen, env);
      assert.equal(response.headers.get("Server-Timing"), null);
      assert.equal(await response.text(), "login");
    }
  } finally {
    for (const name of methods) console[name] = original[name];
  }
  const dumped = logs.join("\n");
  assert.equal(dumped.includes("mengantar"), false);
  assert.equal(dumped.includes(secret), false);
});

test("SP_TIMING=1 menulis durasi tag, r2, render, dan total tanpa URL", async () => {
  const env = {
    ...baseEnv(),
    SP_TIMING: "1",
    NEXTAUTH_URL: "https://stockpilot-preview.jawanimendunia.workers.dev",
    NEXT_INC_CACHE_R2_BUCKET: {
      async get(key: string) {
        assert.equal(key, "incremental-cache/login");
        await new Promise((resolve) => setTimeout(resolve, 20));
        return null;
      },
    },
    NEXT_TAG_CACHE_DO_SHARDED: {
      idFromName(name: string) {
        return name;
      },
      get() {
        return {
          async getTagData(tags: string[]) {
            assert.deepEqual(tags, ["_N_T_/login"]);
            await new Promise((resolve) => setTimeout(resolve, 20));
            return {};
          },
        };
      },
    },
  };
  const response = await handleWorkerFetch({
    request: new Request("https://api-public.mengantar.com/v1/orders?key=rahasia-uji"),
    env,
    ctx: { waitUntil() { /* tutup */ } },
    openNext: async (_request, nextEnv) => {
      const timed = nextEnv as typeof env;
      await timed.NEXT_INC_CACHE_R2_BUCKET.get("incremental-cache/login");
      const stub = timed.NEXT_TAG_CACHE_DO_SHARDED.get();
      await stub.getTagData(["_N_T_/login"]);
      return new Response("login");
    },
  });
  const header = response.headers.get("Server-Timing") ?? "";
  const parts = Object.fromEntries(header.split(",").map((part) => {
    const [name, dur] = part.trim().split(";dur=");
    return [name, Number(dur)];
  }));
  assert.equal(header.includes("http"), false);
  assert.equal(header.includes("login"), false);
  assert.equal(header.includes("placeholder"), false);
  assert.equal(header.includes("mengantar"), false);
  assert.equal(header.includes("rahasia-uji"), false);
  assert.ok(parts.tag > 0);
  assert.ok(parts.r2 > 0);
  assert.ok(parts.total >= parts.tag);
  assert.ok(parts.render >= 0);
  assert.equal(await response.text(), "login");
});
