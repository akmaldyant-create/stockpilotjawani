import test from "node:test";
import assert from "node:assert/strict";
import {
  BOSBOT_HQ_URL,
  BOSBOT_SSO_COOKIE,
  buildBosbotHqLoginUrl,
  buildClearBosbotCookieHeader,
  buildPublicRequestUrl,
  getRequestHostname,
  isBosbotDomain,
  readBosbotCookieFromHeader,
  resolveStokinRole,
  sanitizeCallbackPath,
  verifyBosbotSsoToken,
  type BosbotSsoPayload,
} from "./bosbot-sso";

const SECRET = "test-bosbot-sso-secret-256-bit-value";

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

test("verifyBosbotSsoToken returns ok with resolved stokin role", async () => {
  const now = 1_700_000_000;
  const token = await signJwt({
    sub: "hq-user-1",
    iss: BOSBOT_HQ_URL,
    email: "budi@jawani.id",
    name: "Budi",
    role: "member",
    apps: ["gercep", "stokin"],
    app_roles: { stokin: "WAREHOUSE_STAFF" },
    exp: now + 3600,
  });

  const res = await verifyBosbotSsoToken(token, SECRET, "stokin", now);
  assert.equal(res.status, "ok");
  if (res.status === "ok") {
    assert.equal(res.payload.email, "budi@jawani.id");
    assert.equal(res.role, "WAREHOUSE_STAFF");
  }

  for (const newRole of ["OPS_ADMIN", "PACKER", "INPUT_STAFF"] as const) {
    assert.equal(
      resolveStokinRole({
        sub: "hq-user-new",
        email: "new@jawani.id",
        role: "member",
        app_roles: { stokin: newRole },
        exp: now + 3600,
      } satisfies BosbotSsoPayload),
      newRole
    );
  }
});

test("verifyBosbotSsoToken returns forbidden when stokin is not in apps", async () => {
  const now = 1_700_000_000;
  const token = await signJwt({
    sub: "hq-user-2",
    iss: BOSBOT_HQ_URL,
    email: "cs@jawani.id",
    role: "member",
    apps: ["gercep"],
    app_roles: { gercep: "cs" },
    exp: now + 3600,
  });

  const res = await verifyBosbotSsoToken(token, SECRET, "stokin", now);
  assert.equal(res.status, "forbidden");
});

test("verifyBosbotSsoToken rejects expired, wrong secret, wrong alg/iss, missing sub, and malformed tokens", async () => {
  const now = 1_700_000_000;
  const expired = await signJwt({
    sub: "hq-user-3",
    iss: BOSBOT_HQ_URL,
    email: "a@jawani.id",
    apps: ["stokin"],
    exp: now - 10,
  });
  const wrongSecret = await signJwt(
    {
      sub: "hq-user-4",
      iss: BOSBOT_HQ_URL,
      email: "a@jawani.id",
      apps: ["stokin"],
      exp: now + 3600,
    },
    "other-secret"
  );
  const wrongAlg = await signJwt(
    {
      sub: "hq-user-5",
      iss: BOSBOT_HQ_URL,
      email: "a@jawani.id",
      apps: ["stokin"],
      exp: now + 3600,
    },
    SECRET,
    "HS512"
  );
  const wrongIss = await signJwt({
    sub: "hq-user-6",
    iss: "https://evil.bosbot.id",
    email: "a@jawani.id",
    apps: ["stokin"],
    exp: now + 3600,
  });
  const missingSub = await signJwt({
    iss: BOSBOT_HQ_URL,
    email: "a@jawani.id",
    apps: ["stokin"],
    exp: now + 3600,
  });

  assert.deepEqual(await verifyBosbotSsoToken(expired, SECRET, "stokin", now), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(wrongSecret, SECRET, "stokin", now), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(wrongAlg, SECRET, "stokin", now), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(wrongIss, SECRET, "stokin", now), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(missingSub, SECRET, "stokin", now), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken("not.a.valid.jwt", SECRET, "stokin", now), { status: "invalid" });
  assert.deepEqual(await verifyBosbotSsoToken(null, SECRET, "stokin", now), { status: "missing" });
  assert.deepEqual(await verifyBosbotSsoToken(expired, null, "stokin", now), { status: "missing" });
});

test("resolveStokinRole uses valid app_roles.stokin and safe fallback", () => {
  const base: BosbotSsoPayload = { sub: "1", email: "x@jawani.id", exp: 9999999999 };
  assert.equal(resolveStokinRole({ ...base, role: "member", app_roles: { stokin: "FINANCE" } }), "FINANCE");
  assert.equal(resolveStokinRole({ ...base, role: "admin", app_roles: { stokin: "INVALID" } }), "OWNER");
  assert.equal(resolveStokinRole({ ...base, role: "member", app_roles: { stokin: "INVALID" } }), "STOCK_VIEWER");
  assert.equal(resolveStokinRole({ ...base, role: "admin" }), "OWNER");
  assert.equal(resolveStokinRole({ ...base, role: "member" }), "STOCK_VIEWER");
});

test("cookie parsing, forwarded host/proto, redirect URL, and callback path sanitization", () => {
  assert.equal(readBosbotCookieFromHeader(`foo=1; ${BOSBOT_SSO_COOKIE}=abc.def.ghi; bar=2`), "abc.def.ghi");
  assert.equal(readBosbotCookieFromHeader("foo=1; bar=2"), null);

  assert.equal(isBosbotDomain("stokin.bosbot.id"), true);
  assert.equal(isBosbotDomain("bosbot.id"), true);
  assert.equal(isBosbotDomain("localhost"), false);
  assert.equal(isBosbotDomain("evilbosbot.id"), false);

  const proxyHeaders = new Headers({
    "x-forwarded-host": "stokin.bosbot.id:443, internal.local",
    "x-forwarded-proto": "https",
  });
  assert.equal(getRequestHostname(proxyHeaders, "localhost"), "stokin.bosbot.id");
  assert.equal(
    buildPublicRequestUrl(proxyHeaders, "localhost", "/inventory?wh=1"),
    "https://stokin.bosbot.id/inventory?wh=1"
  );

  assert.match(buildClearBosbotCookieHeader("stokin.bosbot.id"), /Domain=\.bosbot\.id/);
  assert.doesNotMatch(buildClearBosbotCookieHeader("localhost"), /Domain=/);

  assert.equal(
    buildBosbotHqLoginUrl("https://stokin.bosbot.id/inventory"),
    "https://app.bosbot.id/login?next=https%3A%2F%2Fstokin.bosbot.id%2Finventory"
  );

  assert.equal(sanitizeCallbackPath("/inventory?wh=1"), "/inventory?wh=1");
  assert.equal(sanitizeCallbackPath("//evil.com"), null);
  assert.equal(sanitizeCallbackPath("/\\evil.com"), null);
  assert.equal(sanitizeCallbackPath("https://evil.com"), null);
  assert.equal(sanitizeCallbackPath("/login"), null);
  assert.equal(sanitizeCallbackPath("/login/"), null);
  assert.equal(sanitizeCallbackPath("/login#foo"), null);
});
