import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PRISMA_MAX_ATTEMPTS,
  connectionRetryDelayMs,
  isRetryableConnectionError,
  withConnectionRetry,
} from "./prisma-retry";

function trackedSleep() {
  const delays: number[] = [];
  return {
    delays,
    sleep: async (ms: number) => {
      delays.push(ms);
    },
  };
}

test("backoff koneksi eksponensial dan punya jitter", () => {
  assert.equal(connectionRetryDelayMs(1, () => 0), 200);
  assert.equal(connectionRetryDelayMs(1, () => 0.5), 300);
  assert.equal(connectionRetryDelayMs(2, () => 0), 400);
  assert.equal(connectionRetryDelayMs(2, () => 0.5), 600);
});

test("retry melewati timeout statement dan pool, termasuk pesan yang memuat connect", async () => {
  const errors = [
    Object.assign(new Error("Timed out fetching a new connection from the connection pool"), { code: "P2024" }),
    new Error("canceling statement due to statement timeout"),
    new Error("pool timeout while trying to connect"),
    Object.assign(new Error("Operations timed out"), { code: "P1008" }),
    new Error("Failed to connect mapping"),
  ];

  for (const error of errors) {
    assert.equal(isRetryableConnectionError(error), false, error.message);
    const { delays, sleep } = trackedSleep();
    let calls = 0;
    await assert.rejects(
      () =>
        withConnectionRetry(
          async () => {
            calls += 1;
            throw error;
          },
          { sleep, random: () => 0 },
        ),
      (caught: unknown) => caught === error,
    );
    assert.equal(calls, 1);
    assert.deepEqual(delays, []);
  }
});

test("retry koneksi diulang sekali lalu berhasil", async () => {
  const cases = [
    Object.assign(new Error("Can't reach database server at db.example:5432"), { code: "P1001" }),
    Object.assign(new Error("Server has closed the connection."), { errorCode: "P1017" }),
    Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }),
    new Error("read ECONNRESET"),
    new Error("Connection reset by peer"),
    new Error("server closed the connection unexpectedly"),
    new Error("Connection terminated unexpectedly"),
  ];

  assert.equal(PRISMA_MAX_ATTEMPTS, 2);

  for (const error of cases) {
    const { delays, sleep } = trackedSleep();
    let calls = 0;
    const result = await withConnectionRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw error;
        return "ok";
      },
      { sleep, random: () => 0.5 },
    );
    assert.equal(result, "ok");
    assert.equal(calls, 2);
    assert.deepEqual(delays, [300]);
  }
});

test("koneksi yang tetap putus tidak diulang lebih dari sekali", async () => {
  const first = Object.assign(new Error("Can't reach database server"), { code: "P1001" });
  const second = Object.assign(new Error("Connection reset by peer"), { code: "ECONNRESET" });
  const { delays, sleep } = trackedSleep();
  const thrown: unknown[] = [];
  let calls = 0;

  await assert.rejects(
    () =>
      withConnectionRetry(
        async () => {
          calls += 1;
          throw calls === 1 ? first : second;
        },
        { sleep, random: () => 0 },
      ),
    (caught: unknown) => {
      thrown.push(caught);
      return caught === second;
    },
  );

  assert.equal(calls, 2);
  assert.deepEqual(delays, [200]);
  assert.deepEqual(thrown, [second]);
});

test("penyebab di dalam error Prisma tetap diulang, timeout pool tidak", async () => {
  const wrappedReset = new Error("Invalid `prisma.inventory.findMany()` invocation");
  (wrappedReset as Error & { cause?: unknown }).cause = Object.assign(new Error("read ECONNRESET"), {
    code: "ECONNRESET",
  });
  assert.equal(isRetryableConnectionError(wrappedReset), true);

  const pool = Object.assign(new Error("Timed out fetching a new connection from the connection pool"), {
    code: "P2024",
    cause: Object.assign(new Error("Can't reach database server"), { code: "P1001" }),
  });
  assert.equal(isRetryableConnectionError(pool), false);

  const { delays, sleep } = trackedSleep();
  let calls = 0;
  await withConnectionRetry(
    async () => {
      calls += 1;
      if (calls === 1) throw wrappedReset;
      return "pulih";
    },
    { sleep, random: () => 0 },
  );
  assert.equal(calls, 2);
  assert.deepEqual(delays, [200]);
});

test("sumber prisma memasang retry koneksi pada createDb dan getDb", () => {
  const source = readFileSync(new URL("./prisma.ts", import.meta.url), "utf8");
  assert.match(source, /withConnectionRetry\(\(\) => query\(args\)\)/);
  assert.match(source, /export function getDb\(/);
  assert.match(source, /export function createDb\(/);
  assert.match(source, /new AsyncLocalStorage<PrismaClient>\(\)/);
  assert.match(source, /process\.env\.NODE_ENV !== "production"/);
  assert.match(source, /new Proxy/);
  assert.doesNotMatch(source, /includes\("timeout"\)|includes\("pool"\)|includes\("connect"\)/);
});
