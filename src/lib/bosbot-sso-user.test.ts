import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveBosbotSsoUser,
  type BosbotSsoUserStore,
  type LocalStokinUser,
} from "./bosbot-sso-user";
import type { BosbotSsoPayload, StokinRole } from "./bosbot-sso";

function makeStore(initial: LocalStokinUser[] = []) {
  const users = new Map<string, LocalStokinUser>(initial.map((u) => [u.email.toLowerCase(), { ...u }]));
  const updates: { id: string; role: StokinRole }[] = [];
  const lookups: string[] = [];

  const store: BosbotSsoUserStore = {
    async findByEmail(email) {
      lookups.push(email);
      return users.get(email.toLowerCase()) ?? null;
    },
    async updateRole(id, role) {
      updates.push({ id, role });
      for (const [key, user] of users.entries()) {
        if (user.id === id) {
          const next = { ...user, role };
          users.set(key, next);
          return next;
        }
      }
      throw new Error("not found");
    },
  };

  return { store, updates, lookups, users };
}

function user(extra: Partial<LocalStokinUser> = {}): LocalStokinUser {
  return {
    id: "u-1",
    email: "staff@jawani.id",
    name: "Rina Lama",
    role: "STOCK_VIEWER",
    warehouseId: "wh-kediri",
    allowedFeatures: ["inventory", "packing"],
    isActive: true,
    ...extra,
  };
}

function payload(extra: Partial<BosbotSsoPayload> = {}): BosbotSsoPayload {
  return {
    sub: "hq-1",
    email: "staff@jawani.id",
    name: "Nama Dari HQ",
    role: "member",
    apps: ["stokin"],
    app_roles: { stokin: "FINANCE" },
    exp: 9_999_999_999,
    ...extra,
  };
}

test("valid HQ role logs the user in with that role", async () => {
  const { store, updates } = makeStore([user({ role: "FINANCE" })]);
  const result = await resolveBosbotSsoUser(payload(), store);

  assert.ok(result && "id" in result);
  assert.equal(result.role, "FINANCE");
  assert.equal(result.name, "Rina Lama");
  assert.equal(result.warehouseId, "wh-kediri");
  assert.deepEqual(result.allowedFeatures, ["inventory", "packing"]);
  assert.deepEqual(updates, []);
});

test("empty or unknown HQ role is rejected and does not fall back to STOCK_VIEWER", async () => {
  const { store, updates } = makeStore([user()]);

  const empty = await resolveBosbotSsoUser(payload({ app_roles: { stokin: "  " }, role: "member" }), store);
  const missing = await resolveBosbotSsoUser(payload({ app_roles: undefined, role: "admin" }), store);
  const unknown = await resolveBosbotSsoUser(payload({ app_roles: { stokin: "SUPERADMIN" }, role: "admin" }), store);

  assert.deepEqual(empty, { status: "invalid_role" });
  assert.deepEqual(missing, { status: "invalid_role" });
  assert.deepEqual(unknown, { status: "invalid_role" });
  assert.deepEqual(updates, []);
});

test("changed HQ role updates the database role and keeps the StockPilot name", async () => {
  const { store, updates } = makeStore([user({ role: "STOCK_VIEWER", name: "Rina Lama" })]);
  const result = await resolveBosbotSsoUser(
    payload({ name: "Nama Dari HQ", role: "admin", app_roles: { stokin: "HEAD_ADVERTISER" } }),
    store
  );

  assert.ok(result && "id" in result);
  assert.equal(result.role, "HEAD_ADVERTISER");
  assert.equal(result.name, "Rina Lama");
  assert.equal(result.warehouseId, "wh-kediri");
  assert.deepEqual(result.allowedFeatures, ["inventory", "packing"]);
  assert.deepEqual(updates, [{ id: "u-1", role: "HEAD_ADVERTISER" }]);
});

test("WAREHOUSE_STAFF without a warehouse is rejected without a role write", async () => {
  const { store, updates, users } = makeStore([
    user({ role: "FINANCE", warehouseId: null, allowedFeatures: [] }),
  ]);
  const result = await resolveBosbotSsoUser(
    payload({ app_roles: { stokin: "WAREHOUSE_STAFF" } }),
    store
  );

  assert.deepEqual(result, { status: "missing_warehouse" });
  assert.deepEqual(updates, []);
  assert.equal(users.get("staff@jawani.id")?.role, "FINANCE");
});

test("unknown email returns null and does not create a user", async () => {
  const { store, updates, lookups } = makeStore([]);
  const result = await resolveBosbotSsoUser(payload({ email: "baru@jawani.id" }), store);

  assert.equal(result, null);
  assert.deepEqual(lookups, ["baru@jawani.id"]);
  assert.deepEqual(updates, []);
  assert.deepEqual(Object.keys(store).sort(), ["findByEmail", "updateRole"]);
});

test("inactive user is rejected", async () => {
  const { store, updates } = makeStore([user({ isActive: false, role: "FINANCE" })]);
  const result = await resolveBosbotSsoUser(payload(), store);

  assert.equal(result, null);
  assert.deepEqual(updates, []);
});

test("email lookup is trimmed and case-insensitive", async () => {
  const { store, lookups } = makeStore([user()]);
  const result = await resolveBosbotSsoUser(payload({ email: "  Staff@Jawani.ID " }), store);

  assert.deepEqual(lookups, ["staff@jawani.id"]);
  assert.ok(result && "id" in result);
  assert.equal(result.email, "staff@jawani.id");
  assert.equal(result.name, "Rina Lama");
  assert.equal(result.role, "FINANCE");
});
