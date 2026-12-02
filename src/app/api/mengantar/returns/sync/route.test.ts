import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest, NextResponse } from "next/server";
import { handleRtsSyncGet, type RtsSyncHttpDeps } from "@/lib/jobs/rts-sync-http";

function baseDeps(): RtsSyncHttpDeps {
  return {
    requireUserId: async () => ({ response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }),
    enqueueRtsSync: async () => ({ id: "job-rts-1" }),
  };
}

test("GET /api/mengantar/returns/sync fail-closed 401 saat CRON_SECRET kosong atau salah", async () => {
  const prevSecret = process.env.CRON_SECRET;
  const prevKey = process.env.MENGANTAR_API_KEY;
  const prevBase = process.env.MENGANTAR_BASE_URL;
  try {
    process.env.MENGANTAR_API_KEY = "test-key";
    process.env.MENGANTAR_BASE_URL = "https://api-public.mengantar.com";

    delete process.env.CRON_SECRET;
    const noSecretRes = await handleRtsSyncGet(
      new NextRequest("https://stockpilot.example/api/mengantar/returns/sync"),
      baseDeps(),
    );
    assert.equal(noSecretRes.status, 401);

    process.env.CRON_SECRET = "";
    const emptySecretRes = await handleRtsSyncGet(
      new NextRequest("https://stockpilot.example/api/mengantar/returns/sync", {
        headers: { authorization: "Bearer " },
      }),
      baseDeps(),
    );
    assert.equal(emptySecretRes.status, 401);

    process.env.CRON_SECRET = "cron-rts-secret";
    const wrongRes = await handleRtsSyncGet(
      new NextRequest("https://stockpilot.example/api/mengantar/returns/sync", {
        headers: { authorization: "Bearer salah" },
      }),
      baseDeps(),
    );
    assert.equal(wrongRes.status, 401);

    const authedRes = await handleRtsSyncGet(
      new NextRequest("https://stockpilot.example/api/mengantar/returns/sync", {
        headers: { authorization: "Bearer cron-rts-secret" },
      }),
      baseDeps(),
    );
    assert.equal(authedRes.status, 202);
    assert.deepEqual(await authedRes.json(), { jobId: "job-rts-1" });
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
    if (prevKey === undefined) delete process.env.MENGANTAR_API_KEY;
    else process.env.MENGANTAR_API_KEY = prevKey;
    if (prevBase === undefined) delete process.env.MENGANTAR_BASE_URL;
    else process.env.MENGANTAR_BASE_URL = prevBase;
  }
});

test("route.ts mendelegasikan ke handleRtsSyncGet tanpa fallback fail-open lokal", () => {
  const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
  assert.match(source, /handleRtsSyncGet/);
  assert.doesNotMatch(source, /if\s*\(\s*!secret\s*\)\s*return\s+true/);
});
