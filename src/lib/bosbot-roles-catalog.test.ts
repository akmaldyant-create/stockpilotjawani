import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { handleBosbotRolesRequest, type BosbotCatalogRole } from "./bosbot-roles-catalog";
import { computeBosbotRolesToken, sha256Hex } from "./bosbot-roles-token";

const SECRET = "catalog-test-secret";
const NOW = new Date("2026-12-01T00:00:00.000Z");

const ROLES: BosbotCatalogRole[] = [
  {
    key: "OWNER",
    label: "Admin",
    builtin: true,
    legacy: false,
    active: true,
    assignableFromHq: true,
  },
  {
    key: "GUDANG_LUAR",
    label: "Gudang luar",
    builtin: true,
    legacy: false,
    active: true,
    assignableFromHq: false,
  },
];

async function bearer(secret = SECRET): Promise<string> {
  return `Bearer ${await computeBosbotRolesToken(secret)}`;
}

test("token katalog sama dengan HMAC-SHA256 Node", async () => {
  const expected = createHmac("sha256", SECRET).update("bosbot-roles-v1:stokin").digest("hex");
  assert.equal(await computeBosbotRolesToken(SECRET), expected);
  assert.match(expected, /^[0-9a-f]{64}$/);
});

test("GET /api/bosbot/roles bearer benar mengembalikan katalog tanpa izin atau email", async () => {
  const result = await handleBosbotRolesRequest({
    method: "GET",
    authorization: await bearer(),
    secret: SECRET,
    now: NOW,
    loadRoles: async () => [...ROLES].reverse(),
  });
  assert.equal(result.status, 200);
  assert.equal(result.headers["cache-control"], "no-store");
  const body = result.body as {
    app: string;
    version: string;
    generatedAt: string;
    roles: BosbotCatalogRole[];
  };
  assert.equal(body.app, "stokin");
  assert.equal(body.generatedAt, NOW.toISOString());
  assert.deepEqual(body.roles.map((role) => role.key), ["GUDANG_LUAR", "OWNER"]);
  assert.equal(body.version, await sha256Hex(JSON.stringify(body.roles)));
  const encoded = JSON.stringify(body);
  assert.equal(encoded.includes("permission"), false);
  assert.equal(encoded.includes("description"), false);
  assert.equal(encoded.includes("memberCount"), false);
  assert.equal(encoded.includes("@"), false);
  assert.equal(encoded.includes("email"), false);
  assert.deepEqual(Object.keys(body.roles[0]), ["key", "label", "builtin", "legacy", "active", "assignableFromHq"]);
});

test("GET /api/bosbot/roles menolak bearer salah, kosong, atau secret kosong", async () => {
  const loadRoles = async () => {
    throw new Error("db tidak boleh dipanggil");
  };
  for (const input of [
    { authorization: "Bearer salah", secret: SECRET },
    { authorization: null, secret: SECRET },
    { authorization: await bearer(), secret: "" },
    { authorization: await bearer(), secret: "   " },
    { authorization: await bearer("secret-lain"), secret: SECRET },
  ]) {
    const result = await handleBosbotRolesRequest({ method: "GET", ...input, loadRoles });
    assert.equal(result.status, 401);
    assert.deepEqual(result.body, { error: "unauthorized" });
    assert.equal(result.headers["cache-control"], "no-store");
  }
});

test("POST PUT PATCH DELETE /api/bosbot/roles mengembalikan 405", async () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const result = await handleBosbotRolesRequest({
      method,
      authorization: await bearer(),
      secret: SECRET,
    });
    assert.equal(result.status, 405, method);
    assert.deepEqual(result.body, { error: "method_not_allowed" });
    assert.equal(result.headers.allow, "GET");
    assert.equal(result.headers["cache-control"], "no-store");
  }
});
