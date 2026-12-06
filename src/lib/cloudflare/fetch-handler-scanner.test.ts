import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerFetch, isScannerProbePath } from "./fetch-handler";
import type { WaitUntilCtx } from "./types";

function makeCtx(): WaitUntilCtx {
  return { waitUntil() {} };
}

test("isScannerProbePath mendeteksi probe .env/.git/php dan meloloskan rute aplikasi", () => {
  assert.equal(isScannerProbePath("/.env"), true);
  assert.equal(isScannerProbePath("/build/.env"), true);
  assert.equal(isScannerProbePath("/.env.production.local"), true);
  assert.equal(isScannerProbePath("/.aws/credentials"), true);
  assert.equal(isScannerProbePath("/.git/config"), true);
  assert.equal(isScannerProbePath("/wp-login.php"), true);
  assert.equal(isScannerProbePath("/wp-admin/install.php"), true);

  assert.equal(isScannerProbePath("/"), false);
  assert.equal(isScannerProbePath("/manifest.json"), false);
  assert.equal(isScannerProbePath("/api/sidebar-alerts"), false);
  assert.equal(isScannerProbePath("/api/auth/session"), false);
  assert.equal(isScannerProbePath("/input-mengantar"), false);
});

test("handleWorkerFetch menolak probe scanner 404 tanpa memanggil OpenNext", async () => {
  let openNextCalled = false;
  const res = await handleWorkerFetch({
    request: new Request("https://stokin.bosbot.id/.env.production.local"),
    env: { HYPERDRIVE: { connectionString: "postgresql://x:y@127.0.0.1:5432/db" } },
    ctx: makeCtx(),
    openNext: async () => {
      openNextCalled = true;
      return new Response("ok");
    },
  });

  assert.equal(res.status, 404);
  assert.equal(openNextCalled, false);
});
