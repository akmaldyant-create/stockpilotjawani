import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { DELETE as ssoDelete, GET as ssoGet } from "@/app/api/auth/bosbot-sso/route";
import {
  clearBosbotHqCacheForTest,
  configureBosbotHqForTest,
  fetchHqAppMembers,
  verifyHqSession,
} from "@/lib/bosbot-hq-client";
import { canUseCredentialsLogin, resolveBosbotSsoUser, type BosbotSsoUserStore } from "@/lib/bosbot-sso-user";
import { resolveScopedInventoryParams } from "@/lib/inventory-list";
import { canViewSyncJobKind } from "@/lib/jobs/job-access";
import { validateRolePolicy } from "@/lib/permissions";
import { deniesProductApi } from "@/lib/roles";

function b64u(obj: unknown) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

function signJwt(payload: Record<string, unknown>, secret: string) {
  const h = b64u({ alg: "HS256", typ: "JWT" });
  const b = b64u(payload);
  const s = createHmac("sha256", secret).update(`${h}.${b}`).digest("base64url");
  return `${h}.${b}.${s}`;
}

const originalSecret = process.env.BOSBOT_SSO_SECRET;

afterEach(() => {
  clearBosbotHqCacheForTest();
  configureBosbotHqForTest(null);
  if (originalSecret === undefined) delete process.env.BOSBOT_SSO_SECRET;
  else process.env.BOSBOT_SSO_SECRET = originalSecret;
});

test("HQ S2S session verification & logout revocation work via service binding", async () => {
  const secret = "stokin-s2s-test-secret";
  process.env.BOSBOT_SSO_SECRET = secret;
  const now = Math.floor(Date.now() / 1000);
  const revoked: string[] = [];
  let hqState = {
    active: true,
    sub: "u-stokin-1",
    email: "staff@bosbot.id",
    name: "Staff Satu",
    role: "member",
    apps: ["stokin"],
    app_roles: { stokin: "WAREHOUSE_STAFF" },
    must_change_password: false,
    token_version: 3,
  };

  configureBosbotHqForTest({
    ssoSecret: secret,
    service: {
      async fetch(input, init) {
        const req = input instanceof Request ? input : new Request(input, init);
        const url = new URL(req.url);
        assert.equal(req.headers.get("X-Bosbot-App"), "stokin");
        if (url.pathname === "/api/bosbot/session-status") {
          return Response.json(hqState);
        }
        if (url.pathname === "/api/bosbot/revoke-session") {
          const body = (await req.json()) as { sub: string };
          revoked.push(body.sub);
          return Response.json({ ok: true });
        }
        if (url.pathname === "/api/bosbot/apps/stokin/members") {
          return Response.json({
            app: "stokin",
            members: [{ sub: "u-stokin-1", email: "staff@bosbot.id", name: "Staff Satu", role: "WAREHOUSE_STAFF", active: true }],
          });
        }
        return new Response("not found", { status: 404 });
      },
    },
  });

  const okCheck = await verifyHqSession("u-stokin-1", 3);
  assert.equal(okCheck.verified, true);

  const missingVerCheck = await verifyHqSession("u-stokin-1", null);
  assert.equal(missingVerCheck.verified, false);
  if (!missingVerCheck.verified) assert.equal(missingVerCheck.reason, "token_revoked");

  const staleCheck = await verifyHqSession("u-stokin-1", 2);
  assert.equal(staleCheck.verified, false);
  if (!staleCheck.verified) assert.equal(staleCheck.reason, "token_revoked");

  const staleJwt = signJwt({
    sub: "u-stokin-1",
    email: "staff@bosbot.id",
    iss: "https://app.bosbot.id",
    apps: ["stokin"],
    app_roles: { stokin: "WAREHOUSE_STAFF" },
    iat: now,
    exp: now + 3600,
    ver: 2,
  }, secret);

  const getRes = await ssoGet(new Request("https://stokin.bosbot.id/api/auth/bosbot-sso", {
    headers: { Cookie: `bosbot_sso=${staleJwt}` },
  }));
  const getBody = (await getRes.json()) as { status: string };
  assert.equal(getBody.status, "invalid");
  assert.match(getRes.headers.get("set-cookie") ?? "", /Max-Age=0/);

  hqState = { ...hqState, token_version: 2 };
  clearBosbotHqCacheForTest();
  const roster = await fetchHqAppMembers();
  assert.equal(roster.ok, true);
  if (roster.ok) assert.equal(roster.members[0]?.email, "staff@bosbot.id");

  const delRes = await ssoDelete(new Request("https://stokin.bosbot.id/api/auth/bosbot-sso", {
    method: "DELETE",
    headers: { Cookie: `bosbot_sso=${staleJwt}` },
  }));
  assert.equal(delRes.status, 200);
  assert.deepEqual(revoked, ["u-stokin-1"]);
});

test("credentials login rejects internal HQ roles when SSO active while preserving external GUDANG_LUAR", () => {
  assert.equal(
    canUseCredentialsLogin({
      isActive: true,
      warehouseId: null,
      catalog: { key: "OWNER", active: true, assignableFromHq: true, warehouseScoped: false },
      roleKey: "OWNER",
      ssoEnabled: true,
    }),
    false,
  );
  assert.equal(
    canUseCredentialsLogin({
      isActive: true,
      warehouseId: "wh-ext",
      catalog: { key: "GUDANG_LUAR", active: true, assignableFromHq: false, warehouseScoped: true },
      roleKey: "GUDANG_LUAR",
      ssoEnabled: true,
    }),
    true,
  );
  assert.equal(
    canUseCredentialsLogin({
      isActive: true,
      warehouseId: null,
      catalog: { key: "GUDANG_LUAR", active: true, assignableFromHq: false, warehouseScoped: true },
      roleKey: "GUDANG_LUAR",
      ssoEnabled: true,
    }),
    false,
  );
});

test("resolveBosbotSsoUser blocks assignableFromHq=false even on legacy role keys and preserves existing name", async () => {
  const store: BosbotSsoUserStore = {
    async findRole(key) {
      if (key === "PACKER") return { key: "PACKER", active: true, assignableFromHq: false, warehouseScoped: true };
      return { key: "OPS_ADMIN", active: true, assignableFromHq: true, warehouseScoped: false };
    },
    async findByEmail() {
      return {
        id: "u-2",
        name: "Nama Lama",
        email: "ops@bosbot.id",
        role: "STOCK_VIEWER",
        roleKey: "FINANCE",
        warehouseId: null,
        allowedFeatures: [],
        isActive: true,
      };
    },
    async updateRole(id, roleKey) {
      return {
        id,
        name: "Nama Lama",
        email: "ops@bosbot.id",
        role: "OPS_ADMIN",
        roleKey,
        warehouseId: null,
        allowedFeatures: [],
        isActive: true,
      };
    },
    async create() {
      throw new Error("unexpected create");
    },
  };

  const blocked = await resolveBosbotSsoUser({
    sub: "s1",
    email: "packer@bosbot.id",
    apps: ["stokin"],
    app_roles: { stokin: "PACKER" },
    exp: Math.floor(Date.now() / 1000) + 60,
  }, store);
  assert.deepEqual(blocked, { status: "invalid_role" });

  const resolved = await resolveBosbotSsoUser({
    sub: "s2",
    email: "ops@bosbot.id",
    name: "Nama Dari HQ",
    apps: ["stokin"],
    app_roles: { stokin: "OPS_ADMIN" },
    exp: Math.floor(Date.now() / 1000) + 60,
  }, store);
  assert.ok(resolved && "id" in resolved);
  assert.equal(resolved.name, "Nama Lama");
});

test("resolveScopedInventoryParams forces warehouseScoped caller warehouseId and denies unauthorized role", () => {
  const scoped = resolveScopedInventoryParams(
    {
      role: "WAREHOUSE_STAFF",
      roleKey: "WAREHOUSE_STAFF",
      permissions: ["page.inventory"],
      warehouseScoped: true,
      warehouseId: "wh-kediri",
      allowedFeatures: [],
    },
    new URLSearchParams("warehouseId=wh-bogor&page=1"),
  );
  assert.equal(scoped.ok, true);
  if (scoped.ok) {
    assert.equal(scoped.params.get("warehouseId"), "wh-kediri");
  }

  const denied = resolveScopedInventoryParams(
    {
      role: "PACKER",
      roleKey: "PACKER",
      permissions: ["page.packing-scan", "packing.scan"],
      warehouseScoped: true,
      warehouseId: "wh-kediri",
      allowedFeatures: [],
    },
    new URLSearchParams(),
  );
  assert.equal(denied.ok, false);

  const scopedWithAll = resolveScopedInventoryParams(
    {
      role: "WAREHOUSE_STAFF",
      roleKey: "WH_SUPERVISOR",
      permissions: ["page.inventory", "warehouse.all"],
      warehouseScoped: true,
      warehouseId: "wh-kediri",
      allowedFeatures: [],
    },
    new URLSearchParams("warehouseId=wh-bogor&page=1"),
  );
  assert.equal(scopedWithAll.ok, true);
  if (scopedWithAll.ok) {
    assert.equal(scopedWithAll.params.get("warehouseId"), "wh-bogor");
  }
});

test("deniesProductApi, canViewSyncJobKind, validateRolePolicy, and audited route guards behave safely", () => {
  assert.equal(deniesProductApi({ role: "STOCK_VIEWER", roleKey: "GUDANG_LUAR", permissions: ["page.packing-scan", "packing.scan"], warehouseScoped: true, warehouseId: "wh-1" }, "GET", "/api/products/lite"), false);
  assert.equal(deniesProductApi({ role: "STOCK_VIEWER", roleKey: "STOCK_VIEWER", permissions: ["page.inventory"], warehouseScoped: false, warehouseId: null }, "GET", "/api/products/lite"), true);

  const packer = {
    role: "PACKER",
    roleKey: "PACKER",
    permissions: ["page.packing-scan", "packing.scan"],
    warehouseScoped: true,
    warehouseId: "wh-1",
  };
  assert.equal(canViewSyncJobKind(packer, "RTS_SYNC"), true);
  assert.equal(canViewSyncJobKind(packer, "SCALEV_SYNC"), false);

  const builtinBypassIssues = validateRolePolicy({
    action: "update",
    next: {
      key: "CS",
      permissions: ["packing.scan"],
      assignableFromHq: true,
      warehouseScoped: false,
      active: true,
      builtin: true,
    },
  });
  assert.ok(builtinBypassIssues.some((issue) => issue.code === "warehouse_scope"));

  const mutSrc = readFileSync(new URL("../app/api/stock-mutations/route.ts", import.meta.url), "utf8");
  const poSrc = readFileSync(new URL("../app/api/purchase-orders/route.ts", import.meta.url), "utf8");
  const catSrc = readFileSync(new URL("../domains/products/catalog.ts", import.meta.url), "utf8");
  const prodIdSrc = readFileSync(new URL("../app/api/products/[id]/route.ts", import.meta.url), "utf8");
  const hqSyncSrc = readFileSync(new URL("./hq-member-sync.ts", import.meta.url), "utf8");
  const userPatchSrc = readFileSync(new URL("../app/api/users/[id]/route.ts", import.meta.url), "utf8");
  assert.match(mutSrc, /scopedWarehouseId\(access/);
  assert.match(mutSrc, /status:\s*410/);
  assert.doesNotMatch(mutSrc, /recordOutflow|recordInflow/);
  assert.match(poSrc, /supplierId:\s*null,\s*supplier:\s*null/);
  assert.match(catSrc, /options\?\.allowCostSort === false/);
  assert.match(prodIdSrc, /canManageReorder\(access\)/);
  assert.match(hqSyncSrc, /member\.active === false/);
  assert.match(hqSyncSrc, /existing && !existingAssignable/);
  assert.match(hqSyncSrc, /isUniqueConstraintError/);
  assert.match(userPatchSrc, /p\.allowedFeatures !== undefined/);
  assert.match(userPatchSrc, /!ssoInternalUser && p\.role !== undefined && roleDef\?\.assignableFromHq !== false/);

  const loginPageSrc = readFileSync(new URL("../app/(auth)/login/page.tsx", import.meta.url), "utf8");
  const roleAdminSrc = readFileSync(new URL("../domains/roles/role-admin.ts", import.meta.url), "utf8");
  assert.match(loginPageSrc, /BOSBOT_SSO_PASSWORD_CHANGE_REQUIRED/);
  assert.match(loginPageSrc, /buildBosbotHqChangePasswordUrl/);
  assert.match(roleAdminSrc, /NOT:\s*\{\s*legacy:\s*true,\s*active:\s*false\s*\}/);
});

test("GET /api/auth/bosbot-sso surfaces password_change_required and retired legacy roles are rejected", async () => {
  const secret = "stokin-s2s-pw-change-secret";
  process.env.BOSBOT_SSO_SECRET = secret;
  const now = Math.floor(Date.now() / 1000);
  configureBosbotHqForTest({
    ssoSecret: secret,
    service: {
      async fetch() {
        return Response.json({
          active: true,
          sub: "u-temp-pw",
          email: "temp@bosbot.id",
          name: "Temp Pw",
          role: "member",
          apps: ["stokin"],
          app_roles: { stokin: "OPS_ADMIN" },
          must_change_password: true,
          token_version: 1,
        });
      },
    },
  });

  const jwt = signJwt({
    sub: "u-temp-pw",
    email: "temp@bosbot.id",
    iss: "https://app.bosbot.id",
    apps: ["stokin"],
    app_roles: { stokin: "OPS_ADMIN" },
    iat: now,
    exp: now + 3600,
    ver: 1,
  }, secret);

  const res = await ssoGet(new Request("https://stokin.bosbot.id/api/auth/bosbot-sso", {
    headers: { Cookie: `bosbot_sso=${jwt}` },
  }));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { enabled?: boolean; status?: string; reason?: string };
  assert.equal(body.enabled, true);
  assert.equal(body.status, "forbidden");
  assert.equal(body.reason, "password_change_required");

  const retiredCatalog = { key: "STOCK_VIEWER", active: false, assignableFromHq: false, warehouseScoped: false };
  assert.equal(
    canUseCredentialsLogin({
      isActive: true,
      warehouseId: null,
      catalog: retiredCatalog,
      roleKey: "STOCK_VIEWER",
      ssoEnabled: true,
    }),
    false,
  );

  const retiredStore: BosbotSsoUserStore = {
    async findRole() { return retiredCatalog; },
    async findByEmail() { return null; },
    async updateRole() { throw new Error("unexpected"); },
    async create() { throw new Error("unexpected"); },
  };
  const ssoBlocked = await resolveBosbotSsoUser({
    sub: "s-retired",
    email: "retired@bosbot.id",
    apps: ["stokin"],
    app_roles: { stokin: "STOCK_VIEWER" },
    exp: now + 60,
  }, retiredStore);
  assert.deepEqual(ssoBlocked, { status: "invalid_role" });
});
