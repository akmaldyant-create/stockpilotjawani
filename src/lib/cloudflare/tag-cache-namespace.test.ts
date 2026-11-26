import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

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
});
