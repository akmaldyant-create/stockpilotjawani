import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AccessSession } from "./access";
import { handleDataReset } from "./data-reset";

function access(role: AccessSession["role"]): AccessSession {
  return {
    userId: "user-1",
    role,
    warehouseId: null,
    allowedFeatures: [],
    isActive: true,
  };
}

function request(body: unknown) {
  return new NextRequest("https://stockpilot.test/api/reset", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function deps(role: AccessSession["role"] | null) {
  const calls = { sales: 0 };
  return {
    calls,
    handlerDeps: {
      getAccess: async () => (role ? access(role) : null),
      deleteSales: async () => {
        calls.sales += 1;
        return 3;
      },
    },
  };
}

test("reset menolak non-owner dan konfirmasi yang hilang tanpa menghapus data", async () => {
  const outsider = deps("FINANCE");
  const forbidden = await handleDataReset(
    request({ type: "sales", confirm: "HAPUS" }),
    outsider.handlerDeps,
  );
  assert.equal(forbidden.status, 403);
  assert.deepEqual(await forbidden.json(), { error: "Forbidden" });
  assert.deepEqual(outsider.calls, { sales: 0 });

  const anonymous = deps(null);
  const unauthorized = await handleDataReset(
    request({ type: "sales", confirm: "HAPUS" }),
    anonymous.handlerDeps,
  );
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(anonymous.calls, { sales: 0 });

  const owner = deps("OWNER");
  const missing = await handleDataReset(request({ type: "sales" }), owner.handlerDeps);
  assert.equal(missing.status, 400);
  assert.deepEqual(await missing.json(), { error: "Ketik HAPUS untuk konfirmasi" });

  const wrong = await handleDataReset(
    request({ type: "sales", confirm: "hapus" }),
    owner.handlerDeps,
  );
  assert.equal(wrong.status, 400);
  assert.deepEqual(owner.calls, { sales: 0 });

  const mutationsBlocked = await handleDataReset(
    request({ type: "mutations", confirm: "HAPUS" }),
    owner.handlerDeps,
  );
  assert.equal(mutationsBlocked.status, 410);
  assert.deepEqual(owner.calls, { sales: 0 });

  const route = readFileSync(new URL("../app/api/reset/route.ts", import.meta.url), "utf8");
  assert.match(route, /export async function POST/);
  assert.match(route, /getAccess/);
  assert.match(route, /handleDataReset/);
  assert.doesNotMatch(route, /resetMutations/);
});

test("owner dengan konfirmasi HAPUS baru boleh menghapus sales", async () => {
  const owner = deps("OWNER");
  const sales = await handleDataReset(
    request({ type: "sales", confirm: "HAPUS" }),
    owner.handlerDeps,
  );
  assert.equal(sales.status, 200);
  assert.deepEqual(await sales.json(), { ok: true, message: "3 data sales dihapus", count: 3 });
  assert.deepEqual(owner.calls, { sales: 1 });
});
