import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CRON_TO_KIND, CRON_TO_PATH, WRANGLER_CRONS } from "@/lib/cloudflare/types";

function parseJsonc(text: string): unknown {
  const withoutBlock = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const withoutLine = withoutBlock.split("\n").map((line) => {
    const masked = line.replace(/"(?:\\.|[^"\\])*"/g, (token) => " ".repeat(token.length));
    const mark = masked.indexOf("//");
    return mark === -1 ? line : line.slice(0, mark);
  }).join("\n");
  return JSON.parse(withoutLine);
}

test("sync Mengantar tidak bersamaan dengan sync Scalev", () => {
  const vercel = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")) as {
    crons: { path: string; schedule: string }[];
  };
  assert.deepEqual(vercel.crons, []);

  const wrangler = parseJsonc(readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8")) as {
    triggers: { crons: string[] };
    env: {
      preview: { triggers: { crons: string[] } };
      production: { triggers: { crons: string[] } };
    };
  };
  const schedules = [...WRANGLER_CRONS];
  assert.deepEqual(wrangler.triggers.crons, schedules);
  assert.deepEqual(wrangler.env.production.triggers.crons, schedules);
  assert.deepEqual(wrangler.env.preview.triggers.crons, []);
  assert.equal(CRON_TO_KIND["0 20 * * *"], "SCALEV_SYNC");
  assert.equal(CRON_TO_KIND["15 20 * * *"], "MENGANTAR_PICKUP_SYNC");
  assert.equal(CRON_TO_KIND["0 0 * * *"], "RTS_SYNC");
  assert.notEqual(CRON_TO_KIND["0 20 * * *"], CRON_TO_KIND["15 20 * * *"]);
  assert.equal(CRON_TO_PATH["0 20 * * *"], "/api/scalev/sync");
  assert.equal(CRON_TO_PATH["15 20 * * *"], "/api/mengantar/sync");
  assert.equal(CRON_TO_PATH["0 0 * * *"], "/api/mengantar/returns/sync");
  assert.equal(CRON_TO_PATH["0 3,6,11 * * *"], "/api/rop/sync-restock");
});
