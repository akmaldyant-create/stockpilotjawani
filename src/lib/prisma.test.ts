import assert from "node:assert/strict";
import test from "node:test";
import { createAdapterDb, createDb, dbContext, getDb, prisma, workersInteractiveTransaction } from "./prisma";

const DUMMY_URL = "postgresql://user:pass@127.0.0.1:1/stockpilot_s1?connect_timeout=1";
const URL_A = "postgresql://user:pass@127.0.0.1:1/stockpilot_s1_a?connect_timeout=1";
const URL_B = "postgresql://user:pass@127.0.0.1:1/stockpilot_s1_b?connect_timeout=1";

const previousDatabaseUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL = DUMMY_URL;

const opened: Array<{ $disconnect: () => Promise<unknown> }> = [];

function track<T extends { $disconnect: () => Promise<unknown> }>(client: T): T {
  opened.push(client);
  return client;
}

test.after(async () => {
  await Promise.all(opened.map((client) => client.$disconnect().catch(() => undefined)));
  if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
});

async function expectConnectionRetry(client: { $queryRawUnsafe: (query: string) => Promise<unknown> }) {
  const started = Date.now();
  await assert.rejects(
    () => client.$queryRawUnsafe("SELECT 1"),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Can't reach database server/);
      return true;
    },
  );
  const elapsed = Date.now() - started;
  // withConnectionRetry tidur minimal 200ms sebelum percobaan kedua. Tanpa retry, port 1 gagal dalam puluhan ms.
  assert.ok(elapsed >= 150, `withConnectionRetry tidak aktif (${elapsed}ms)`);
}

test("getDb", { concurrency: false }, async (t) => {
  await t.test("tanpa store ALS mengembalikan singleton yang sama", () => {
    const first = track(getDb());
    const second = getDb();
    assert.equal(first, second);
    assert.equal(getDb(), second);
    assert.equal(typeof prisma.$transaction, "function");
  });

  await t.test("di dalam als.run client per store", async () => {
    const singleton = getDb();
    const storeA = track(createDb(URL_A));
    const storeB = track(createDb(URL_B));
    assert.notEqual(storeA, storeB);
    assert.notEqual(storeA, singleton);
    assert.notEqual(storeB, singleton);

    await dbContext.run(storeA, async () => {
      assert.equal(getDb(), storeA);
      assert.equal(getDb(), storeA);
      await dbContext.run(storeB, async () => {
        assert.equal(getDb(), storeB);
      });
      assert.equal(getDb(), storeA);
    });

    assert.equal(getDb(), singleton);
  });

  await t.test("withConnectionRetry tetap aktif di kedua jalur", async () => {
    const singleton = getDb();
    const perStore = track(createDb(URL_A));
    await expectConnectionRetry(singleton);
    await dbContext.run(perStore, async () => {
      assert.equal(getDb(), perStore);
      await expectConnectionRetry(getDb());
    });
    assert.equal(getDb(), singleton);
  });
});

test("timeout transaksi interaktif hanya naik di jalur Workers", () => {
  const vercel = track(createDb(DUMMY_URL)) as unknown as {
    _engineConfig?: { transactionOptions?: { maxWait?: number; timeout?: number } };
  };
  const workers = track(createAdapterDb(DUMMY_URL)) as unknown as {
    _engineConfig?: { transactionOptions?: { maxWait?: number; timeout?: number } };
  };
  assert.equal(vercel._engineConfig?.transactionOptions?.maxWait, 2_000);
  assert.equal(vercel._engineConfig?.transactionOptions?.timeout, 5_000);
  assert.equal(workers._engineConfig?.transactionOptions?.maxWait, workersInteractiveTransaction.maxWait);
  assert.equal(workers._engineConfig?.transactionOptions?.timeout, workersInteractiveTransaction.timeout);
  assert.deepEqual(workersInteractiveTransaction, { maxWait: 3_000, timeout: 8_000 });
});

test("proxy prisma: operator in, method, transaksi interaktif, dan set", async () => {
  assert.equal("user" in prisma, true);
  assert.equal("$transaction" in prisma, true);
  assert.equal("bukanModel" in prisma, false);

  const txRows = ["dari-tx"];
  const stub = {
    marker: "client",
    user: {
      async findMany() {
        return ["dari-user"];
      },
    },
    async $transaction(this: { marker: string }, fn: (tx: { user: { findMany: () => Promise<string[]> } }) => Promise<unknown>) {
      assert.equal(this.marker, "client");
      return fn({
        user: {
          async findMany() {
            return txRows;
          },
        },
      });
    },
  };

  await dbContext.run(stub as unknown as import("@prisma/client").PrismaClient, async () => {
    const client = prisma as unknown as {
      user: { findMany: () => Promise<string[]> };
      $transaction: (fn: (tx: { user: { findMany: () => Promise<string[]> } }) => Promise<unknown>) => Promise<unknown>;
      note?: string;
    };
    assert.equal("user" in prisma, true);
    assert.equal("$transaction" in prisma, true);
    assert.equal(Object.hasOwn(prisma, "user"), true);
    assert.deepEqual(await client.user.findMany(), ["dari-user"]);
    const seen: string[] = [];
    await client.$transaction(async (tx) => {
      const rows = await tx.user.findMany();
      seen.push(...rows);
    });
    assert.deepEqual(seen, txRows);
    client.note = "di-client";
    assert.equal((stub as { note?: string }).note, "di-client");
    assert.equal(client.note, "di-client");
  });
});
