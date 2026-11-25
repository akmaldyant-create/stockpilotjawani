import test from "node:test";
import assert from "node:assert/strict";
import {
  BOSBOT_SSO_PASSWORD_PLACEHOLDER,
  syncBosbotSsoUser,
  type BosbotSsoUserStore,
  type LocalStokinUser,
} from "./bosbot-sso-user";
import type { BosbotSsoPayload } from "./bosbot-sso";

function makeStore(initial: LocalStokinUser[] = []) {
  const users = new Map<string, LocalStokinUser>(initial.map((u) => [u.email.toLowerCase(), { ...u }]));
  let updated = 0;
  let created = 0;
  let lastCreatedPassword = "";

  const store: BosbotSsoUserStore = {
    async findByEmail(email) {
      return users.get(email.toLowerCase()) ?? null;
    },
    async updateIdentity(id, data) {
      updated += 1;
      for (const [k, u] of users.entries()) {
        if (u.id === id) {
          const next = { ...u, name: data.name, role: data.role };
          users.set(k, next);
          return next;
        }
      }
      throw new Error("not found");
    },
    async createUser(data) {
      created += 1;
      lastCreatedPassword = data.hashedPassword;
      const next: LocalStokinUser = {
        id: `user-${created}`,
        email: data.email,
        name: data.name,
        role: data.role,
        warehouseId: null,
        allowedFeatures: [],
        isActive: true,
      };
      users.set(data.email.toLowerCase(), next);
      return next;
    },
  };

  return { store, getStats: () => ({ updated, created, lastCreatedPassword }) };
}

const basePayload: BosbotSsoPayload = {
  sub: "hq-1",
  email: "Staff@Jawani.id",
  name: "Rina Gudang",
  role: "member",
  apps: ["stokin"],
  app_roles: { stokin: "WAREHOUSE_STAFF" },
  exp: 9_999_999_999,
};

test("syncBosbotSsoUser updates role and name while preserving warehouseId and allowedFeatures", async () => {
  const { store, getStats } = makeStore([
    {
      id: "u-1",
      email: "staff@jawani.id",
      name: "Rina Lama",
      role: "STOCK_VIEWER",
      warehouseId: "wh-bandung",
      allowedFeatures: ["inventory", "packing"],
      isActive: true,
    },
  ]);

  const user = await syncBosbotSsoUser(basePayload, store);
  assert.ok(user);
  assert.equal(user.role, "WAREHOUSE_STAFF");
  assert.equal(user.name, "Rina Gudang");
  assert.equal(user.warehouseId, "wh-bandung");
  assert.deepEqual(user.allowedFeatures, ["inventory", "packing"]);
  assert.equal(getStats().updated, 1);
  assert.equal(getStats().created, 0);
});

test("syncBosbotSsoUser rejects inactive local user", async () => {
  const { store, getStats } = makeStore([
    {
      id: "u-2",
      email: "staff@jawani.id",
      name: "Rina",
      role: "WAREHOUSE_STAFF",
      warehouseId: "wh-1",
      allowedFeatures: [],
      isActive: false,
    },
  ]);

  const user = await syncBosbotSsoUser(basePayload, store);
  assert.equal(user, null);
  assert.equal(getStats().updated, 0);
});

test("syncBosbotSsoUser auto-provisions new user with unmatchable password placeholder", async () => {
  const { store, getStats } = makeStore([]);

  const user = await syncBosbotSsoUser(basePayload, store);
  assert.ok(user);
  assert.equal(user.email, "staff@jawani.id");
  assert.equal(user.role, "WAREHOUSE_STAFF");
  assert.equal(user.warehouseId, null);
  assert.deepEqual(user.allowedFeatures, []);
  assert.equal(user.isActive, true);
  assert.equal(getStats().created, 1);
  assert.equal(getStats().lastCreatedPassword, BOSBOT_SSO_PASSWORD_PLACEHOLDER);
});
