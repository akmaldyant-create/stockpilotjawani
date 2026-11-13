import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("sync Mengantar tidak bersamaan dengan sync Scalev", () => {
  const config = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")) as {
    crons: { path: string; schedule: string }[];
  };
  const schedule = Object.fromEntries(config.crons.map((cron) => [cron.path, cron.schedule]));
  assert.equal(schedule["/api/scalev/sync"], "0 20 * * *");
  assert.equal(schedule["/api/mengantar/sync"], "15 20 * * *");
  assert.equal(schedule["/api/mengantar/returns/sync"], "0 0 * * *");
  assert.equal(config.crons.length, 3);
});
