import test from "node:test";
import assert from "node:assert/strict";
import {
  BOSBOT_HQ_URL,
  BOSBOT_SSO_COOKIE,
  buildBosbotHqChangePasswordUrl,
  buildBosbotHqLoginUrl,
  buildClearBosbotCookieHeader,
  buildPublicRequestUrl,
  getRequestHostname,
  isBosbotDomain,
  isBosbotSsoSessionStale,
  readBosbotCookieFromHeader,
  readStokinAppRole,
  sanitizeCallbackPath,
  verifyBosbotSsoToken,
} from "./bosbot-sso";

const SECRET = "test-bosbot-sso-secret-256-bit-value";
const NOW = 1_700_000_000;
const MAX_AGE = 30 * 86400 + 60;

function toBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signJwt(
  payload: Record<string, unknown>,
  secret = SECRET,
  alg = "HS256"
): Promise<string> {
  const header = toBase64Url(JSON.stringify({ alg, typ: "JWT" }));
  const body = toBase64Url(JSON.stringify(payload));
  const data = new TextEncoder().encode(`${header}.${body}`);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
  return `${header}.${body}.${toBase64Url(sig)}`;
}

function claims(extra: Record<string, unknown> = {}) {
  return {
    sub: "hq-user-1",
    iss: BOSBOT_HQ_URL,
    email: "budi@jawani.id",
    apps: ["stokin"],
    iat: NOW,
    exp: NOW + 3600,
    ...extra,
  };
}

test("verifyBosbotSsoToken accepts a valid token without a role field", async () => {
  const token = await signJwt(claims({
    name: "Budi",
    role: "member",
    apps: ["gercep", "stokin"],
    app_roles: { stokin: "WAREHOUSE_STAFF" },
    iat: NOW - 10,
  }));

  const res = await verifyBosbotSsoToken(token, SECRET, "stokin", NOW);
  assert.equal(res.status, "ok");
  if (res.status === "ok") {
    assert.equal(res.payload.email, "budi@jawani.id");
    assert.equal("role" in res, false);
    assert.equal(readStokinAppRole(res.payload), "WAREHOUSE_STAFF");
  }

  for (const newRole of ["OPS_ADMIN", "PACKER", "INPUT_STAFF"] as const) {
    assert.equal(
      readStokinAppRole({
        app_roles: { stokin: newRole },
      }),
      newRole
    );
  }

  const atSkew = await signJwt(claims({ iat: NOW + 60, exp: NOW + 120 }));
  assert.equal((await verifyBosbotSsoToken(atSkew, SECRET, "stokin", NOW)).status, "ok");

  const atMaxAge = await signJwt(claims({ iat: NOW, exp: NOW + MAX_AGE }));
  assert.equal((await verifyBosbotSsoToken(atMaxAge, SECRET, "stokin", NOW)).status, "ok");
});

test("verifyBosbotSsoToken returns forbidden when stokin is not in apps", async () => {
  const token = await signJwt(claims({
    sub: "hq-user-2",
    email: "cs@jawani.id",
    role: "member",
    apps: ["gercep"],
    app_roles: { gercep: "cs" },
  }));

  const res = await verifyBosbotSsoToken(token, SECRET, "stokin", NOW);
  assert.equal(res.status, "forbidden");
});

test("verifyBosbotSsoToken rejects expired, missing iat, future iat, and tokens older than 30 days", async () => {
  const expired = await signJwt(claims({ exp: NOW - 10 }));
  const expEqualsNow = await signJwt(claims({ iat: NOW - 30, exp: NOW }));
  const missingIat = await signJwt(claims({ iat: undefined }));
  const futureIat = await signJwt(claims({ iat: NOW + 61, exp: NOW + 120 }));
  const tooOld = await signJwt(claims({
    iat: NOW - (30 * 86400),
    exp: NOW + 120,
  }));

  assert.deepEqual(await verifyBosbotSsoToken(expired, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(expEqualsNow, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(missingIat, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(futureIat, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(tooOld, SECRET, "stokin", NOW), { status: "invalid" });
});

test("verifyBosbotSsoToken rejects wrong alg, alg none, wrong iss, wrong secret, and oversized tokens", async () => {
  const wrongSecret = await signJwt(claims(), "other-secret");
  const wrongAlg = await signJwt(claims(), SECRET, "HS512");
  const header = toBase64Url(JSON.stringify({ alg: "none", typ: "JWT" }));
  const body = toBase64Url(JSON.stringify(claims()));
  const algNone = `${header}.${body}.`;
  const wrongIss = await signJwt(claims({ iss: "https://evil.bosbot.id" }));
  const missingSub = await signJwt(claims({ sub: undefined }));

  assert.deepEqual(await verifyBosbotSsoToken(wrongSecret, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(wrongAlg, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(algNone, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(wrongIss, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(missingSub, SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken("a".repeat(4097), SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken("not.a.valid.jwt", SECRET, "stokin", NOW), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(null, SECRET, "stokin", NOW), { status: "missing" });
  assert.deepEqual(await verifyBosbotSsoToken(await signJwt(claims()), null, "stokin", NOW), { status: "missing" });
});

test("readStokinAppRole only checks the role key format and does not fall back", () => {
  assert.equal(readStokinAppRole({ app_roles: { stokin: "FINANCE" } }), "FINANCE");
  assert.equal(readStokinAppRole({ app_roles: { stokin: " STOCK_VIEWER " } }), "STOCK_VIEWER");
  assert.equal(readStokinAppRole({ app_roles: { stokin: "INVENTORY_CONTROL" } }), "INVENTORY_CONTROL");
  assert.equal(readStokinAppRole({ app_roles: { stokin: "" } }), null);
  assert.equal(readStokinAppRole({ app_roles: { stokin: "owner" } }), null);
  assert.equal(readStokinAppRole({ app_roles: { stokin: "A" } }), null);
  assert.equal(readStokinAppRole({ app_roles: { stokin: "BAD KEY" } }), null);
  assert.equal(readStokinAppRole({}), null);
});

test("session stale reads warehouse need from the token flag when it is present", () => {
  const base = {
    ssoEmail: "budi@jawani.id",
    ssoSub: "hq-1",
    ssoRole: "GUDANG_LUAR",
    sessionEmail: "budi@jawani.id",
    sessionSub: "hq-1",
    sessionRole: "GUDANG_LUAR",
    sessionWarehouseId: null as string | null,
    sessionWarehouseScoped: true,
  };
  assert.equal(isBosbotSsoSessionStale(base), true);
  assert.equal(isBosbotSsoSessionStale({ ...base, sessionWarehouseId: "wh-bogor" }), false);
  assert.equal(isBosbotSsoSessionStale({
    ...base,
    ssoRole: "FINANCE",
    sessionRole: "FINANCE",
    sessionWarehouseScoped: false,
    sessionWarehouseId: null,
  }), false);
  assert.equal(isBosbotSsoSessionStale({
    ...base,
    sessionRole: "OPS_ADMIN",
    sessionWarehouseScoped: true,
    sessionWarehouseId: "wh-bogor",
  }), true);
});

test("proxy treats email, sub, role changes, a missing role, or a warehouse role without a warehouse as stale", () => {
  const current = {
    ssoEmail: "budi@jawani.id",
    ssoSub: "hq-1",
    ssoRole: "FINANCE",
    sessionEmail: "budi@jawani.id",
    sessionSub: "hq-1",
    sessionRole: "FINANCE",
    sessionWarehouseId: "wh-1",
  };

  assert.equal(isBosbotSsoSessionStale(current), false);
  assert.equal(isBosbotSsoSessionStale({ ...current, sessionEmail: " Budi@Jawani.id " }), false);
  assert.equal(isBosbotSsoSessionStale({ ...current, sessionEmail: "lain@jawani.id" }), true);
  assert.equal(isBosbotSsoSessionStale({ ...current, sessionSub: "hq-2" }), true);
  assert.equal(isBosbotSsoSessionStale({ ...current, sessionSub: null }), false);
  assert.equal(isBosbotSsoSessionStale({ ...current, sessionRole: "OWNER" }), true);
  assert.equal(isBosbotSsoSessionStale({ ...current, ssoRole: null }), true);
  assert.equal(isBosbotSsoSessionStale({
    ...current,
    ssoRole: "WAREHOUSE_STAFF",
    sessionRole: "WAREHOUSE_STAFF",
    sessionWarehouseId: null,
  }), true);
  assert.equal(isBosbotSsoSessionStale({
    ...current,
    ssoRole: "WAREHOUSE_STAFF",
    sessionRole: "WAREHOUSE_STAFF",
    sessionWarehouseId: "wh-kediri",
  }), false);
  assert.equal(isBosbotSsoSessionStale({
    ...current,
    ssoRole: "PACKER",
    sessionRole: "PACKER",
    sessionWarehouseId: null,
  }), true);
  assert.equal(isBosbotSsoSessionStale({
    ...current,
    ssoRole: "FINANCE",
    sessionRole: "PACKER",
    sessionWarehouseId: null,
  }), true);
  assert.equal(isBosbotSsoSessionStale({
    ...current,
    ssoRole: "PACKER",
    sessionRole: "PACKER",
    sessionWarehouseId: "wh-kediri",
  }), false);
  assert.equal(isBosbotSsoSessionStale({
    ssoEmail: null,
    ssoSub: null,
    ssoRole: null,
    sessionEmail: "budi@jawani.id",
    sessionSub: null,
    sessionRole: "OWNER",
    sessionWarehouseId: null,
  }), false);

  assert.equal(isBosbotSsoSessionStale({ ...current, ssoVer: 3, sessionVer: 3 }), false);
  assert.equal(isBosbotSsoSessionStale({ ...current, ssoVer: 3, sessionVer: 2 }), true);
  assert.equal(isBosbotSsoSessionStale({ ...current, ssoVer: 3, sessionVer: null }), true);
  assert.equal(isBosbotSsoSessionStale({ ...current, ssoVer: null, sessionVer: null }), false);
});

test("cookie parsing, host precedence, redirect URL, and callback path sanitization", () => {
  assert.equal(readBosbotCookieFromHeader(`foo=1; ${BOSBOT_SSO_COOKIE}=abc.def.ghi; bar=2`), "abc.def.ghi");
  assert.equal(readBosbotCookieFromHeader("foo=1; bar=2"), null);

  assert.equal(isBosbotDomain("stokin.bosbot.id"), true);
  assert.equal(isBosbotDomain("bosbot.id"), true);
  assert.equal(isBosbotDomain("localhost"), false);
  assert.equal(isBosbotDomain("evilbosbot.id"), false);

  const hostWins = new Headers({
    host: "stokin.bosbot.id",
    "x-forwarded-host": "evil.example",
    "x-forwarded-proto": "https",
  });
  assert.equal(getRequestHostname(hostWins, "localhost"), "stokin.bosbot.id");
  assert.equal(
    buildPublicRequestUrl(hostWins, "localhost", "/inventory?wh=1"),
    "https://stokin.bosbot.id/inventory?wh=1"
  );

  const proxyHeaders = new Headers({
    "x-forwarded-host": "stokin.bosbot.id:443, internal.local",
    "x-forwarded-proto": "https",
  });
  assert.equal(getRequestHostname(proxyHeaders, "localhost"), "stokin.bosbot.id");

  assert.match(buildClearBosbotCookieHeader("stokin.bosbot.id"), /Domain=\.bosbot\.id/);
  assert.doesNotMatch(buildClearBosbotCookieHeader("localhost"), /Domain=/);

  assert.equal(
    buildBosbotHqLoginUrl("https://stokin.bosbot.id/inventory"),
    "https://app.bosbot.id/login?next=https%3A%2F%2Fstokin.bosbot.id%2Finventory"
  );
  assert.equal(
    buildBosbotHqChangePasswordUrl(),
    "https://app.bosbot.id/?action=change-password"
  );
  assert.equal(
    buildBosbotHqChangePasswordUrl("https://stokin.bosbot.id/inventory"),
    "https://app.bosbot.id/?action=change-password&next=https%3A%2F%2Fstokin.bosbot.id%2Finventory"
  );

  assert.equal(sanitizeCallbackPath("/inventory?wh=1"), "/inventory?wh=1");
  assert.equal(sanitizeCallbackPath("//evil.com"), null);
  assert.equal(sanitizeCallbackPath("/\\evil.com"), null);
  assert.equal(sanitizeCallbackPath("https://evil.com"), null);
  assert.equal(sanitizeCallbackPath("/login"), null);
  assert.equal(sanitizeCallbackPath("/login/"), null);
  assert.equal(sanitizeCallbackPath("/login#foo"), null);
});
