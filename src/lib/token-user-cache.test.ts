import assert from "node:assert/strict";
import test from "node:test";
import {
  getCachedTokenUser,
  invalidateTokenUserCache,
  setCachedTokenUser,
  type TokenUserSnapshot,
} from "./token-user-cache";

function sampleUser(name: string): TokenUserSnapshot {
  return {
    email: `${name}@jawani.id`,
    name,
    role: "OWNER",
    roleKey: "OWNER",
    warehouseId: null,
    allowedFeatures: [],
    isActive: true,
    definition: {
      active: true,
      warehouseScoped: false,
      permissions: ["inventory.view"],
    },
    roleLabel: "Owner",
  };
}

test("token-user-cache menyimpan, kedaluwarsa sesuai TTL, dan di-invalidasi per user/global", () => {
  invalidateTokenUserCache();

  const t0 = 1_000_000;
  assert.deepEqual(getCachedTokenUser("u-1", t0), { hit: false });

  setCachedTokenUser("u-1", sampleUser("andi"), 30_000, t0);
  setCachedTokenUser("u-2", null, 30_000, t0);

  const hit1 = getCachedTokenUser("u-1", t0 + 10_000);
  assert.equal(hit1.hit, true);
  assert.equal(hit1.value?.name, "andi");

  const hitNull = getCachedTokenUser("u-2", t0 + 10_000);
  assert.equal(hitNull.hit, true);
  assert.equal(hitNull.value, null);

  assert.deepEqual(getCachedTokenUser("u-1", t0 + 30_000), { hit: false });

  setCachedTokenUser("u-1", sampleUser("andi"), 30_000, t0);
  setCachedTokenUser("u-3", sampleUser("budi"), 30_000, t0);
  invalidateTokenUserCache("u-1");
  assert.deepEqual(getCachedTokenUser("u-1", t0 + 1_000), { hit: false });
  assert.equal(getCachedTokenUser("u-3", t0 + 1_000).hit, true);

  invalidateTokenUserCache();
  assert.deepEqual(getCachedTokenUser("u-3", t0 + 1_000), { hit: false });
});

test("token-user-cache membatasi ukuran maksimum agar tidak memakan memori", () => {
  invalidateTokenUserCache();
  const t0 = 2_000_000;
  for (let i = 0; i < 510; i++) {
    setCachedTokenUser(`user-${i}`, sampleUser(`u${i}`), 30_000, t0);
  }
  assert.deepEqual(getCachedTokenUser("user-0", t0 + 100), { hit: false });
  assert.equal(getCachedTokenUser("user-509", t0 + 100).hit, true);
  invalidateTokenUserCache();
});
