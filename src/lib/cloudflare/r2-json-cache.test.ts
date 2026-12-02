import assert from "node:assert/strict";
import test from "node:test";
import {
  deleteR2JsonCacheFromContext,
  readR2JsonCacheFromContext,
  writeR2JsonCacheToContext,
  type R2ContextLike,
} from "./r2-json-cache";

function createMockContext(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const waited: Promise<unknown>[] = [];
  const context: R2ContextLike = {
    env: {
      NEXT_INC_CACHE_R2_BUCKET: {
        async get(key) {
          const val = store.get(key);
          return val === undefined ? null : { text: async () => val };
        },
        async put(key, value) {
          store.set(key, value);
        },
        async delete(key) {
          store.delete(key);
        },
      },
    },
    ctx: {
      waitUntil(promise) {
        waited.push(promise);
      },
    },
  };
  return {
    context,
    store,
    flush: () => Promise.all(waited),
  };
}

test("read/write/delete R2 JSON cache handles hit, expiry, corrupt JSON, and missing binding", async () => {
  assert.equal(await readR2JsonCacheFromContext("k", null), null);
  assert.equal(await readR2JsonCacheFromContext("k", { env: {} }), null);

  const mock = createMockContext({
    expired: JSON.stringify({ data: { a: 1 }, expiresAt: 1000 }),
    corrupt: "{not-json",
  });

  assert.equal(await readR2JsonCacheFromContext("expired", mock.context, 2000), null);
  assert.equal(await readR2JsonCacheFromContext("corrupt", mock.context, 2000), null);

  writeR2JsonCacheToContext("fresh", { count: 42 }, 60_000, mock.context, 10_000);
  await mock.flush();

  assert.deepEqual(await readR2JsonCacheFromContext("fresh", mock.context, 20_000), { count: 42 });
  assert.equal(await readR2JsonCacheFromContext("fresh", mock.context, 80_000), null);

  deleteR2JsonCacheFromContext("fresh", mock.context);
  await mock.flush();
  assert.equal(await readR2JsonCacheFromContext("fresh", mock.context, 20_000), null);
});
