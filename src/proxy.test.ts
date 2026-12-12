import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, test } from "node:test";
import { NextRequest } from "next/server";
import { encode, type JWT } from "next-auth/jwt";
import { BOSBOT_HQ_URL, BOSBOT_SSO_COOKIE } from "@/lib/bosbot-sso";
import {
  clearLoginFailures,
  clearLoginRateLimitForTests,
  isLoginRateLimited,
  recordLoginFailure,
} from "@/lib/login-rate-limit";
import { isMutationOriginAllowed } from "@/lib/origin-guard";
import { proxy } from "@/proxy";

const TEST_NEXTAUTH_SECRET = "test-nextauth-secret-for-proxy";
const TEST_SSO_SECRET = "test-bosbot-sso-secret-for-proxy";

const originalEnv = {
  NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
  NEXTAUTH_URL: process.env.NEXTAUTH_URL,
  BOSBOT_SSO_SECRET: process.env.BOSBOT_SSO_SECRET,
};

function restoreEnv() {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

afterEach(() => {
  restoreEnv();
});

function b64u(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

function signSsoJwt(payload: Record<string, unknown>, secret = TEST_SSO_SECRET): string {
  const header = b64u({ alg: "HS256", typ: "JWT" });
  const body = b64u(payload);
  const sig = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

function setupSsoEnv() {
  process.env.NEXTAUTH_SECRET = TEST_NEXTAUTH_SECRET;
  process.env.NEXTAUTH_URL = "https://stokin.bosbot.id";
  process.env.BOSBOT_SSO_SECRET = TEST_SSO_SECRET;
}

async function makeCookies(args: {
  ssoVer?: number;
  sessionToken: JWT;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const ssoJwt = signSsoJwt({
    sub: "admin-root-001",
    email: "jawanimendunia@gmail.com",
    name: "Admin Bosbot",
    role: "admin",
    apps: ["stokin"],
    app_roles: { stokin: "OWNER" },
    ver: args.ssoVer ?? 3,
    iss: BOSBOT_HQ_URL,
    iat: now,
    exp: now + 3600,
  });
  const nextAuthJwt = await encode({
    token: args.sessionToken,
    secret: TEST_NEXTAUTH_SECRET,
  });
  return `${BOSBOT_SSO_COOKIE}=${ssoJwt}; __Secure-next-auth.session-token=${nextAuthJwt}`;
}

function makeRequest(path: string, cookieHeader: string): NextRequest {
  return new NextRequest(`https://stokin.bosbot.id${path}`, {
    headers: {
      host: "stokin.bosbot.id",
      cookie: cookieHeader,
    },
  });
}

test("proxy lets /api/auth/* and /login pass through when NextAuth token has isActive=false", async () => {
  setupSsoEnv();
  const cookie = await makeCookies({
    ssoVer: 3,
    sessionToken: {
      id: "user-1",
      email: "jawanimendunia@gmail.com",
      role: "OWNER",
      roleKey: "OWNER",
      warehouseId: null,
      allowedFeatures: [],
      bosbotSub: "admin-root-001",
      bosbotVer: 3,
      isActive: false,
    },
  });

  const ssoCheckRes = await proxy(makeRequest("/api/auth/bosbot-sso", cookie));
  assert.equal(ssoCheckRes.status, 200);
  assert.equal(ssoCheckRes.headers.get("x-middleware-next"), "1");

  const sessionRes = await proxy(makeRequest("/api/auth/session", cookie));
  assert.equal(sessionRes.status, 200);
  assert.equal(sessionRes.headers.get("x-middleware-next"), "1");

  const loginRes = await proxy(makeRequest("/login", cookie));
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.headers.get("x-middleware-next"), "1");

  const apiRes = await proxy(makeRequest("/api/inventory", cookie));
  assert.equal(apiRes.status, 401);
  assert.deepEqual(await apiRes.json(), { error: "Akun nonaktif" });

  const pageRes = await proxy(makeRequest("/dashboard", cookie));
  assert.equal(pageRes.status, 307);
  const location = new URL(pageRes.headers.get("location") ?? "");
  assert.equal(location.pathname, "/login");
  assert.equal(location.searchParams.get("callbackUrl"), "/dashboard");

  const prePr78InactiveCookie = await makeCookies({
    ssoVer: 3,
    sessionToken: {
      id: "user-1",
      email: "jawanimendunia@gmail.com",
      role: "OWNER",
      roleKey: "OWNER",
      warehouseId: null,
      allowedFeatures: [],
      bosbotSub: "admin-root-001",
      isActive: false,
    },
  });
  const prePr78SsoRes = await proxy(makeRequest("/api/auth/bosbot-sso", prePr78InactiveCookie));
  assert.equal(prePr78SsoRes.status, 200);
  assert.equal(prePr78SsoRes.headers.get("x-middleware-next"), "1");
});

test("proxy redirects to /login for SSO resync when NextAuth token lacks matching bosbotVer", async () => {
  setupSsoEnv();

  const missingVerCookie = await makeCookies({
    ssoVer: 3,
    sessionToken: {
      id: "user-1",
      email: "jawanimendunia@gmail.com",
      role: "OWNER",
      roleKey: "OWNER",
      warehouseId: null,
      allowedFeatures: [],
      bosbotSub: "admin-root-001",
      isActive: true,
    },
  });
  const missingVerRes = await proxy(makeRequest("/", missingVerCookie));
  assert.equal(missingVerRes.status, 307);
  const missingVerLoc = new URL(missingVerRes.headers.get("location") ?? "");
  assert.equal(missingVerLoc.pathname, "/login");
  assert.equal(missingVerLoc.searchParams.get("callbackUrl"), "/");

  const staleVerCookie = await makeCookies({
    ssoVer: 3,
    sessionToken: {
      id: "user-1",
      email: "jawanimendunia@gmail.com",
      role: "OWNER",
      roleKey: "OWNER",
      warehouseId: null,
      allowedFeatures: [],
      bosbotSub: "admin-root-001",
      bosbotVer: 2,
      isActive: true,
    },
  });
  const staleVerRes = await proxy(makeRequest("/", staleVerCookie));
  assert.equal(staleVerRes.status, 307);
  const staleVerLoc = new URL(staleVerRes.headers.get("location") ?? "");
  assert.equal(staleVerLoc.pathname, "/login");
  assert.equal(staleVerLoc.searchParams.get("callbackUrl"), "/");
});

test("proxy blocks cross-origin and same-site subdomain mutations on /api/* while allowing same-origin", async () => {
  setupSsoEnv();
  const cookie = await makeCookies({
    ssoVer: 3,
    sessionToken: {
      id: "user-1",
      email: "jawanimendunia@gmail.com",
      role: "OWNER",
      roleKey: "OWNER",
      warehouseId: null,
      allowedFeatures: [],
      bosbotSub: "admin-root-001",
      bosbotVer: 3,
      isActive: true,
    },
  });

  const evilOriginReq = new NextRequest("https://stokin.bosbot.id/api/inventory", {
    method: "POST",
    headers: {
      host: "stokin.bosbot.id",
      cookie,
      origin: "https://evil.bosbot.id",
    },
  });
  const evilOriginRes = await proxy(evilOriginReq);
  assert.equal(evilOriginRes.status, 403);

  const sameSiteReq = new NextRequest("https://stokin.bosbot.id/api/inventory", {
    method: "POST",
    headers: {
      host: "stokin.bosbot.id",
      cookie,
      "sec-fetch-site": "same-site",
    },
  });
  const sameSiteRes = await proxy(sameSiteReq);
  assert.equal(sameSiteRes.status, 403);

  const sameOriginReq = new NextRequest("https://stokin.bosbot.id/api/inventory", {
    method: "POST",
    headers: {
      host: "stokin.bosbot.id",
      cookie,
      origin: "https://stokin.bosbot.id",
      "sec-fetch-site": "same-origin",
    },
  });
  const sameOriginRes = await proxy(sameOriginReq);
  assert.equal(sameOriginRes.status, 200);
  assert.equal(sameOriginRes.headers.get("x-middleware-next"), "1");
});

test("origin-guard and login-rate-limit enforce strict origin and 5-attempt lockout", () => {
  assert.equal(
    isMutationOriginAllowed(new Headers({ referer: "https://evil.bosbot.id/page" }), "https://stokin.bosbot.id"),
    false
  );
  assert.equal(
    isMutationOriginAllowed(new Headers({ referer: "https://stokin.bosbot.id/inventory" }), "https://stokin.bosbot.id"),
    true
  );

  clearLoginRateLimitForTests();
  for (let i = 0; i < 4; i += 1) {
    recordLoginFailure("partner@gudang.id", 1000 + i);
    assert.equal(isLoginRateLimited("partner@gudang.id", 1005), false);
  }
  recordLoginFailure("partner@gudang.id", 1005);
  assert.equal(isLoginRateLimited("partner@gudang.id", 1010), true);
  clearLoginFailures("partner@gudang.id");
  assert.equal(isLoginRateLimited("partner@gudang.id", 1010), false);
});
