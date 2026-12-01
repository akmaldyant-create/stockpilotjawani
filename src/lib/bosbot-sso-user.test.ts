import test from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import {
  resolveBosbotSsoUser,
  type BosbotSsoUserCreate,
  type BosbotSsoUserStore,
  type LocalStokinUser,
} from "./bosbot-sso-user";
import type { BosbotSsoPayload, StokinRole } from "./bosbot-sso";
import { isLegacyRoleKey, LEGACY_WAREHOUSE_SCOPED } from "./permissions";
import type { RoleCatalogRecord } from "./bosbot-sso-user";

function catalogRole(key: string): RoleCatalogRecord | null {
  if (!isLegacyRoleKey(key)) return null;
  return {
    key,
    active: true,
    assignableFromHq: true,
    warehouseScoped: LEGACY_WAREHOUSE_SCOPED[key],
  };
}

function makeStore(initial: LocalStokinUser[] = []) {
  const users = new Map<string, LocalStokinUser>(initial.map((u) => [u.email.toLowerCase(), { ...u }]));
  const updates: { id: string; role: string; roleKey: string }[] = [];
  const lookups: string[] = [];
  const creates: BosbotSsoUserCreate[] = [];
  let seq = 1;

  const store: BosbotSsoUserStore = {
    async findByEmail(email) {
      lookups.push(email);
      const found = users.get(email.toLowerCase());
      return found ? { ...found, allowedFeatures: [...found.allowedFeatures] } : null;
    },
    async updateRole(id, roleKey) {
      updates.push({ id, role: roleKey, roleKey });
      for (const [key, user] of users.entries()) {
        if (user.id === id) {
          const next = { ...user, role: roleKey as StokinRole, roleKey };
          users.set(key, next);
          return { ...next, allowedFeatures: [...next.allowedFeatures] };
        }
      }
      throw new Error("not found");
    },
    async findRole(key) {
      return catalogRole(key);
    },
    async create(input) {
      creates.push({ ...input, allowedFeatures: [...input.allowedFeatures] });
      const row: LocalStokinUser = {
        id: `new-${seq++}`,
        email: input.email,
        name: input.name,
        role: input.role,
        roleKey: input.roleKey,
        warehouseId: input.warehouseId,
        allowedFeatures: [...input.allowedFeatures],
        isActive: input.isActive,
      };
      users.set(input.email.toLowerCase(), row);
      return { ...row, allowedFeatures: [...row.allowedFeatures] };
    },
  };

  return { store, updates, lookups, users, creates };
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

function uniqueEmailError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed on the fields: (`email`)", {
    code: "P2002",
    clientVersion: "test",
    meta: { target: ["email"] },
  });
}

function assertPasswordIsHashOnly(input: BosbotSsoUserCreate, result: LocalStokinUser) {
  assert.equal(typeof input.hashedPassword, "string");
  assert.notEqual(input.hashedPassword, "");
  assert.match(input.hashedPassword, /^\$2[aby]\$/);
  assert.equal(JSON.stringify(result).includes(input.hashedPassword), false);
  assert.equal("hashedPassword" in result, false);
  assert.equal("plainPassword" in input, false);
  assert.equal("password" in input, false);
  assert.deepEqual(Object.keys(input).sort(), [
    "allowedFeatures",
    "createdById",
    "email",
    "hashedPassword",
    "isActive",
    "name",
    "role",
    "roleKey",
    "warehouseId",
  ]);
}

test("valid HQ role logs the user in with that role", async () => {
  const { store, updates, creates } = makeStore([user({ role: "FINANCE" })]);
  const result = await resolveBosbotSsoUser(payload(), store);

  assert.ok(result && "id" in result);
  assert.equal(result.role, "FINANCE");
  assert.equal(result.name, "Rina Lama");
  assert.equal(result.warehouseId, "wh-kediri");
  assert.deepEqual(result.allowedFeatures, ["inventory", "packing"]);
  assert.deepEqual(updates, []);
  assert.deepEqual(creates, []);
});

test("empty or unknown HQ role is rejected and does not fall back to STOCK_VIEWER", async () => {
  const { store, updates, creates } = makeStore([]);

  const empty = await resolveBosbotSsoUser(payload({ app_roles: { stokin: "  " }, role: "member" }), store);
  const missing = await resolveBosbotSsoUser(payload({ app_roles: undefined, role: "admin" }), store);
  const unknown = await resolveBosbotSsoUser(payload({ app_roles: { stokin: "SUPERADMIN" }, role: "admin" }), store);

  assert.deepEqual(empty, { status: "invalid_role" });
  assert.deepEqual(missing, { status: "invalid_role" });
  assert.deepEqual(unknown, { status: "invalid_role" });
  assert.deepEqual(updates, []);
  assert.deepEqual(creates, []);
});

test("existing active user with a different HQ role updates only the role", async () => {
  const original = user({ role: "STOCK_VIEWER", name: "Rina Lama" });
  const { store, updates, creates, users } = makeStore([original]);
  const result = await resolveBosbotSsoUser(
    payload({ name: "Nama Dari HQ", role: "admin", app_roles: { stokin: "HEAD_ADVERTISER" } }),
    store,
  );

  assert.ok(result && "id" in result);
  assert.equal(result.role, "HEAD_ADVERTISER");
  assert.equal(result.name, "Rina Lama");
  assert.equal(result.warehouseId, "wh-kediri");
  assert.deepEqual(result.allowedFeatures, ["inventory", "packing"]);
  assert.equal(result.isActive, true);
  assert.deepEqual(updates, [{ id: "u-1", role: "HEAD_ADVERTISER", roleKey: "HEAD_ADVERTISER" }]);
  assert.deepEqual(creates, []);
  assert.equal(users.get("staff@jawani.id")?.role, "HEAD_ADVERTISER");
  assert.equal(users.get("staff@jawani.id")?.name, "Rina Lama");
  assert.equal(users.get("staff@jawani.id")?.warehouseId, "wh-kediri");
});

test("WAREHOUSE_STAFF without a warehouse is rejected without a role write", async () => {
  const { store, updates, creates, users } = makeStore([
    user({ role: "FINANCE", warehouseId: null, allowedFeatures: [] }),
  ]);
  const result = await resolveBosbotSsoUser(
    payload({ app_roles: { stokin: "WAREHOUSE_STAFF" } }),
    store,
  );

  assert.deepEqual(result, { status: "missing_warehouse" });
  assert.deepEqual(updates, []);
  assert.deepEqual(creates, []);
  assert.equal(users.get("staff@jawani.id")?.role, "FINANCE");
});

test("PACKER without a warehouse is rejected for existing and new users", async () => {
  const existing = makeStore([
    user({ role: "PACKER", warehouseId: null, allowedFeatures: [] }),
  ]);
  const existingResult = await resolveBosbotSsoUser(
    payload({ app_roles: { stokin: "PACKER" } }),
    existing.store,
  );
  assert.deepEqual(existingResult, { status: "missing_warehouse" });
  assert.deepEqual(existing.updates, []);
  assert.deepEqual(existing.creates, []);
  assert.equal(existing.users.get("staff@jawani.id")?.role, "PACKER");

  const storedPacker = makeStore([
    user({ role: "PACKER", warehouseId: null, name: "Rina Lama", allowedFeatures: ["packing"] }),
  ]);
  const storedResult = await resolveBosbotSsoUser(
    payload({ app_roles: { stokin: "FINANCE" }, name: "Nama Dari HQ" }),
    storedPacker.store,
  );
  assert.ok(storedResult && "id" in storedResult);
  assert.equal(storedResult.role, "FINANCE");
  assert.equal(storedResult.name, "Rina Lama");
  assert.equal(storedResult.warehouseId, null);
  assert.deepEqual(storedResult.allowedFeatures, ["packing"]);
  assert.deepEqual(storedPacker.updates, [{ id: "u-1", role: "FINANCE", roleKey: "FINANCE" }]);
  assert.deepEqual(storedPacker.creates, []);

  const fresh = makeStore([]);
  const freshResult = await resolveBosbotSsoUser(
    payload({ email: "packer.baru@jawani.id", name: "Packer Baru", app_roles: { stokin: "PACKER" } }),
    fresh.store,
  );
  assert.deepEqual(freshResult, { status: "missing_warehouse" });
  assert.equal(fresh.creates.length, 1);
  assert.equal(fresh.creates[0]?.role, "PACKER");
  assert.equal(fresh.creates[0]?.warehouseId, null);
  assert.equal(fresh.creates[0]?.isActive, true);
  assert.deepEqual(fresh.creates[0]?.allowedFeatures, []);
  assert.equal(fresh.creates[0]?.createdById, null);
  assert.equal(fresh.creates[0]?.name, "Packer Baru");

  const staff = makeStore([]);
  const staffResult = await resolveBosbotSsoUser(
    payload({ email: "gudang.baru@jawani.id", name: "Staff Gudang", app_roles: { stokin: "WAREHOUSE_STAFF" } }),
    staff.store,
  );
  assert.deepEqual(staffResult, { status: "missing_warehouse" });
  assert.equal(staff.creates.length, 1);
  assert.equal(staff.creates[0]?.role, "WAREHOUSE_STAFF");
  assert.equal(staff.creates[0]?.warehouseId, null);
  assert.equal(staff.creates[0]?.isActive, true);
  assert.deepEqual(staff.creates[0]?.allowedFeatures, []);
  assert.equal(staff.creates[0]?.createdById, null);
  assert.equal(staff.creates[0]?.name, "Staff Gudang");
});

test("PACKER with a warehouse still logs in and is not rewritten", async () => {
  const original = user({ role: "PACKER", warehouseId: "wh-kediri" });
  const { store, updates, creates } = makeStore([original]);
  const result = await resolveBosbotSsoUser(payload({ app_roles: { stokin: "PACKER" } }), store);

  assert.ok(result && "id" in result);
  assert.equal(result.role, "PACKER");
  assert.equal(result.warehouseId, "wh-kediri");
  assert.deepEqual(updates, []);
  assert.deepEqual(creates, []);
});

test("new email is created from the HQ role without returning the password", async () => {
  const { store, updates, creates, lookups } = makeStore([]);
  const result = await resolveBosbotSsoUser(
    payload({ email: "  Baru@Jawani.id ", name: "Siti Baru", app_roles: { stokin: "FINANCE" } }),
    store,
  );

  assert.deepEqual(lookups, ["baru@jawani.id"]);
  assert.equal(updates.length, 0);
  assert.equal(creates.length, 1);
  const created = creates[0]!;
  assert.equal(created.email, "baru@jawani.id");
  assert.equal(created.name, "Siti Baru");
  assert.equal(created.role, "FINANCE");
  assert.deepEqual(created.allowedFeatures, []);
  assert.equal(created.createdById, null);
  assert.equal(created.isActive, true);
  assert.equal(created.warehouseId, null);
  assert.ok(result && "id" in result);
  assert.equal(result.role, "FINANCE");
  assert.equal(result.name, "Siti Baru");
  assert.equal(result.email, "baru@jawani.id");
  assert.equal(result.isActive, true);
  assert.deepEqual(result.allowedFeatures, []);
  assert.equal(result.warehouseId, null);
  assertPasswordIsHashOnly(created, result);

  const again = makeStore([]);
  await resolveBosbotSsoUser(payload({ email: "lain@jawani.id" }), again.store);
  assert.notEqual(again.creates[0]?.hashedPassword, created.hashedPassword);
});

test("new user without a usable name falls back to the email local part", async () => {
  const { store, creates } = makeStore([]);
  const result = await resolveBosbotSsoUser(
    payload({ email: "siti.ayu@jawani.id", name: "   ", app_roles: { stokin: "OPS_ADMIN" } }),
    store,
  );

  assert.ok(result && "id" in result);
  assert.equal(result.name, "siti.ayu");
  assert.equal(result.role, "OPS_ADMIN");
  assert.equal(creates[0]?.name, "siti.ayu");
  assert.equal(creates[0]?.createdById, null);
  assert.equal(creates[0]?.isActive, true);
});

test("inactive user is rejected and is not created or reactivated", async () => {
  const { store, updates, creates, users } = makeStore([
    user({ isActive: false, role: "FINANCE" }),
  ]);
  const result = await resolveBosbotSsoUser(
    payload({ app_roles: { stokin: "HEAD_ADVERTISER" } }),
    store,
  );

  assert.equal(result, null);
  assert.deepEqual(updates, []);
  assert.deepEqual(creates, []);
  assert.equal(users.get("staff@jawani.id")?.isActive, false);
  assert.equal(users.get("staff@jawani.id")?.role, "FINANCE");
});

test("email lookup is trimmed and case-insensitive", async () => {
  const { store, lookups, creates } = makeStore([user({ role: "FINANCE" })]);
  const result = await resolveBosbotSsoUser(payload({ email: "  Staff@Jawani.ID " }), store);

  assert.deepEqual(lookups, ["staff@jawani.id"]);
  assert.ok(result && "id" in result);
  assert.equal(result.email, "staff@jawani.id");
  assert.equal(result.name, "Rina Lama");
  assert.equal(result.role, "FINANCE");
  assert.deepEqual(creates, []);
});

test("blank email does not create a user", async () => {
  const { store, creates, lookups } = makeStore([]);
  const result = await resolveBosbotSsoUser(payload({ email: "   " }), store);

  assert.equal(result, null);
  assert.deepEqual(creates, []);
  assert.deepEqual(lookups, []);
});

test("unique email race re-reads the existing user and syncs only the role", async () => {
  const raced = user({
    id: "u-race",
    email: "baru@jawani.id",
    name: "Sudah Ada",
    role: "STOCK_VIEWER",
    allowedFeatures: ["inventory"],
    warehouseId: "wh-bogor",
  });
  let lookups = 0;
  const creates: BosbotSsoUserCreate[] = [];
  const updates: { id: string; role: string; roleKey: string }[] = [];
  const store: BosbotSsoUserStore = {
    async findByEmail() {
      lookups += 1;
      return lookups === 1 ? null : { ...raced, allowedFeatures: [...raced.allowedFeatures] };
    },
    async updateRole(id, roleKey) {
      updates.push({ id, role: roleKey, roleKey });
      return { ...raced, role: roleKey as StokinRole, roleKey };
    },
    async findRole(key) {
      return catalogRole(key);
    },
    async create(input) {
      creates.push(input);
      throw uniqueEmailError();
    },
  };

  const result = await resolveBosbotSsoUser(
    payload({ email: "baru@jawani.id", name: "Nama Dari HQ", app_roles: { stokin: "FINANCE" } }),
    store,
  );

  assert.equal(lookups, 2);
  assert.equal(creates.length, 1);
  assert.deepEqual(updates, [{ id: "u-race", role: "FINANCE", roleKey: "FINANCE" }]);
  assert.ok(result && "id" in result);
  assert.equal(result.id, "u-race");
  assert.equal(result.role, "FINANCE");
  assert.equal(result.name, "Sudah Ada");
  assert.equal(result.warehouseId, "wh-bogor");
  assert.deepEqual(result.allowedFeatures, ["inventory"]);
  assert.notEqual(creates[0]?.hashedPassword, "");
});

test("unique email race follows the normal rules for inactive users and packers", async () => {
  async function race(found: LocalStokinUser, hqRole: StokinRole) {
    let lookups = 0;
    const updates: { id: string; role: string; roleKey: string }[] = [];
    const store: BosbotSsoUserStore = {
      async findByEmail() {
        lookups += 1;
        return lookups === 1 ? null : { ...found };
      },
      async updateRole(id, roleKey) {
        updates.push({ id, role: roleKey, roleKey });
        return { ...found, role: roleKey as StokinRole, roleKey };
      },
      async findRole(key) {
        return catalogRole(key);
      },
      async create() {
        throw uniqueEmailError();
      },
    };
    const result = await resolveBosbotSsoUser(
      payload({ email: found.email, app_roles: { stokin: hqRole } }),
      store,
    );
    return { result, updates, lookups };
  }

  const inactive = await race(
    user({ email: "nonaktif@jawani.id", isActive: false, role: "FINANCE" }),
    "HEAD_ADVERTISER",
  );
  assert.equal(inactive.result, null);
  assert.deepEqual(inactive.updates, []);
  assert.equal(inactive.lookups, 2);

  const packer = await race(user({
    email: "packer@jawani.id",
    role: "FINANCE",
    warehouseId: null,
    allowedFeatures: [],
  }), "PACKER");
  assert.deepEqual(packer.result, { status: "missing_warehouse" });
  assert.deepEqual(packer.updates, []);
});

test("create errors other than an email unique conflict propagate", async () => {
  const store: BosbotSsoUserStore = {
    async findByEmail() {
      return null;
    },
    async updateRole() {
      throw new Error("should not update");
    },
    async create() {
      throw new Error("db down");
    },
    async findRole(key) {
      return catalogRole(key);
    },
  };

  await assert.rejects(
    () => resolveBosbotSsoUser(payload({ email: "baru@jawani.id" }), store),
    /db down/,
  );
});

test("unique conflict with no user on re-read propagates", async () => {
  const store: BosbotSsoUserStore = {
    async findByEmail() {
      return null;
    },
    async updateRole() {
      throw new Error("should not update");
    },
    async create() {
      throw uniqueEmailError();
    },
    async findRole(key) {
      return catalogRole(key);
    },
  };

  await assert.rejects(
    () => resolveBosbotSsoUser(payload({ email: "baru@jawani.id" }), store),
    (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002",
  );
});

test("peran custom aktif bisa login, nonaktif atau tidak ada invalid_role, terikat gudang tanpa gudang missing_warehouse", async () => {
  const active = makeStore([]);
  active.store.findRole = async (key) => {
    if (key === "ADMIN_RETUR") return { key, active: true, assignableFromHq: true, warehouseScoped: false };
    return catalogRole(key);
  };
  const loggedIn = await resolveBosbotSsoUser(
    payload({ email: "retur@jawani.id", name: "Retur", app_roles: { stokin: "ADMIN_RETUR" } }),
    active.store,
  );
  assert.ok(loggedIn && "id" in loggedIn);
  assert.equal(loggedIn.role, "STOCK_VIEWER");
  assert.equal(loggedIn.roleKey, "ADMIN_RETUR");

  const inactive = makeStore([]);
  inactive.store.findRole = async (key) => {
    if (key === "ADMIN_RETUR") return { key, active: false, assignableFromHq: true, warehouseScoped: false };
    return catalogRole(key);
  };
  assert.deepEqual(
    await resolveBosbotSsoUser(payload({ app_roles: { stokin: "ADMIN_RETUR" } }), inactive.store),
    { status: "invalid_role" },
  );

  const missing = makeStore([]);
  missing.store.findRole = async () => null;
  assert.deepEqual(
    await resolveBosbotSsoUser(payload({ app_roles: { stokin: "TIDAK_ADA" } }), missing.store),
    { status: "invalid_role" },
  );

  const scoped = makeStore([]);
  scoped.store.findRole = async (key) => {
    if (key === "GUDANG_MITRA") return { key, active: true, assignableFromHq: true, warehouseScoped: true };
    return catalogRole(key);
  };
  assert.deepEqual(
    await resolveBosbotSsoUser(
      payload({ email: "mitra@jawani.id", name: "Mitra", app_roles: { stokin: "GUDANG_MITRA" } }),
      scoped.store,
    ),
    { status: "missing_warehouse" },
  );
  assert.equal(scoped.creates[0]?.role, "STOCK_VIEWER");
  assert.equal(scoped.creates[0]?.roleKey, "GUDANG_MITRA");
  assert.equal(scoped.creates[0]?.warehouseId, null);
});

test("roleKey custom aktif ditulis bersama bayangan STOCK_VIEWER", async () => {
  const { store, creates } = makeStore([]);
  store.findRole = async (key) => {
    if (key !== "ADMIN_RETUR") return catalogRole(key);
    return { key, active: true, assignableFromHq: true, warehouseScoped: false };
  };
  const result = await resolveBosbotSsoUser(
    payload({ email: "retur@jawani.id", name: "Retur", app_roles: { stokin: "ADMIN_RETUR" } }),
    store,
  );
  assert.ok(result && "id" in result);
  assert.equal(result.role, "STOCK_VIEWER");
  assert.equal(result.roleKey, "ADMIN_RETUR");
  assert.equal(creates[0]?.role, "STOCK_VIEWER");
  assert.equal(creates[0]?.roleKey, "ADMIN_RETUR");
});

test("roleKey tidak dikenal, nonaktif, atau tidak dari HQ ditolak", async () => {
  const missing = makeStore([]);
  const unknown = await resolveBosbotSsoUser(
    payload({ app_roles: { stokin: "TIDAK_ADA" } }),
    missing.store,
  );
  assert.deepEqual(unknown, { status: "invalid_role" });

  const { store } = makeStore([]);
  store.findRole = async (key) => {
    if (key === "CS") return { key, active: false, assignableFromHq: true, warehouseScoped: false };
    if (key === "GUDANG_LUAR") return { key, active: true, assignableFromHq: false, warehouseScoped: true };
    return catalogRole(key);
  };
  assert.deepEqual(
    await resolveBosbotSsoUser(payload({ app_roles: { stokin: "CS" } }), store),
    { status: "invalid_role" },
  );
  assert.deepEqual(
    await resolveBosbotSsoUser(payload({ app_roles: { stokin: "GUDANG_LUAR" } }), store),
    { status: "invalid_role" },
  );
});

test("roleKey lama tetap diterima walau katalog kosong, dan yang terikat gudang tanpa gudang ditolak", async () => {
  const { store, creates } = makeStore([]);
  store.findRole = async () => null;
  const finance = await resolveBosbotSsoUser(
    payload({ email: "finance.baru@jawani.id", app_roles: { stokin: "FINANCE" } }),
    store,
  );
  assert.ok(finance && "id" in finance);
  assert.equal(finance.role, "FINANCE");
  assert.equal(finance.roleKey, "FINANCE");
  assert.equal(creates[0]?.roleKey, "FINANCE");

  const packer = await resolveBosbotSsoUser(
    payload({ email: "packer.baru@jawani.id", name: "Packer", app_roles: { stokin: "PACKER" } }),
    store,
  );
  assert.deepEqual(packer, { status: "missing_warehouse" });
  assert.equal(creates[1]?.role, "PACKER");
  assert.equal(creates[1]?.roleKey, "PACKER");
});

test("ganti peran menulis roleKey dan role enum", async () => {
  const { store, updates, users } = makeStore([user({ role: "FINANCE", roleKey: "FINANCE" })]);
  const result = await resolveBosbotSsoUser(
    payload({ app_roles: { stokin: "OPS_ADMIN" } }),
    store,
  );
  assert.ok(result && "id" in result);
  assert.equal(result.role, "OPS_ADMIN");
  assert.equal(result.roleKey, "OPS_ADMIN");
  assert.deepEqual(updates, [{ id: "u-1", role: "OPS_ADMIN", roleKey: "OPS_ADMIN" }]);
  assert.equal(users.get("staff@jawani.id")?.roleKey, "OPS_ADMIN");
});
